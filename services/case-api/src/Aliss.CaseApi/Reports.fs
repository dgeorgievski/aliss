namespace Aliss.CaseApi

open System
open System.IO
open System.Text.Json
open System.Globalization
open Microsoft.AspNetCore.Http
open Microsoft.AspNetCore.Antiforgery
open Microsoft.Extensions.Configuration
open Npgsql

type ReportDto = { caseId: Guid; state: string; revision: int64; findings: string; impression: string; authorSubjectId: string; finalizedAt: Nullable<DateTimeOffset> }
exception ReportRejected of int * string

module Reports =
  let private reject status code = raise(ReportRejected(status,code))
  let private problem status code = Results.Problem(statusCode=Nullable status,title="Report request could not be completed",extensions=dict["code",box code])
  let private guarded action =
    try action() with
    | ReportRejected(status,code) -> problem status code
    | _ -> problem 503 "persistence-unavailable"
  let private connect (config:IConfiguration) =
    let conn = new NpgsqlConnection(config.GetConnectionString "cases")
    conn.Open()
    conn
  let private command (conn:NpgsqlConnection) (tx:NpgsqlTransaction) sql (values:(string*obj) list) =
    let cmd = new NpgsqlCommand(sql,conn,tx)
    cmd.CommandTimeout <- 10
    for key,value in values do cmd.Parameters.AddWithValue(key,value) |> ignore
    cmd
  let private active sessionActive ctx = if not(sessionActive ctx) then reject 401 "session-expired"
  let private actorFor authenticate ctx =
    match authenticate ctx with
    | Error _ -> reject 401 "session-expired"
    | Ok actor when actor.Role<>Radiologist && actor.Role<>ClinicUser -> reject 403 "forbidden"
    | Ok actor -> actor
  let private owned conn tx id (actor:Identity) =
    use cmd = command conn tx "select state,assigned_radiologist_subject_id from cases where case_id=@id and clinic_id=@clinic for update" ["id",box id;"clinic",box actor.Clinic]
    use reader = cmd.ExecuteReader()
    if not(reader.Read()) then reject 404 "case-not-found"
    if actor.Role=Radiologist && (reader.GetString(0)<>"assigned" || reader.IsDBNull(1) || reader.GetString(1)<>actor.Subject) then reject 403 "forbidden"
  let private read conn tx id =
    use cmd = command conn tx "select state,revision,findings,impression,author_subject_id,finalized_at from case_reports where case_id=@id" ["id",box id]
    use r = cmd.ExecuteReader()
    if r.Read() then
      {caseId=id;state=r.GetString 0;revision=r.GetInt64 1;findings=r.GetString 2;impression=r.GetString 3;authorSubjectId=r.GetString 4;finalizedAt=if r.IsDBNull 5 then Nullable() else Nullable(r.GetFieldValue<DateTimeOffset> 5)}
    else {caseId=id;state="Draft";revision=0L;findings="";impression="";authorSubjectId=null;finalizedAt=Nullable()}
  let private respond (ctx:HttpContext) report =
    ctx.Response.Headers.ETag <- $"\"{report.revision}\""
    Results.Ok report
  let get config authenticate sessionActive id (ctx:HttpContext) = guarded(fun () ->
    let actor = actorFor authenticate ctx
    use conn = connect config
    use tx = conn.BeginTransaction()
    owned conn tx id actor
    let report = read conn tx id
    if actor.Role=ClinicUser && report.state<>"Final" then reject 404 "report-not-available"
    active sessionActive ctx
    tx.Commit()
    respond ctx report)
  let precondition (ctx:HttpContext) =
    let tag = ctx.Request.Headers.IfMatch.ToString()
    if tag="" then reject 428 "precondition-required"
    if tag.Length<3 || tag[0]<>'"' || tag[tag.Length-1]<>'"' then reject 400 "invalid-etag"
    match Int64.TryParse(tag.Substring(1,tag.Length-2),NumberStyles.None,CultureInfo.InvariantCulture) with
    | true,value when value>=0L -> value
    | _ -> reject 400 "invalid-etag"
  // Bounded even when Content-Length is absent. Allow JSON-escaped UTF-16 input.
  let private body (ctx:HttpContext) =
    let cap = 128*1024
    use bytes = new MemoryStream()
    let buffer = Array.zeroCreate<byte> 4096
    let mutable finished = false
    while not finished do
      let count = ctx.Request.Body.ReadAsync(buffer.AsMemory(),ctx.RequestAborted).AsTask().GetAwaiter().GetResult()
      if count=0 then finished <- true
      else
        if bytes.Length+int64 count>int64 cap then reject 413 "report-body-too-large"
        bytes.Write(buffer,0,count)
    try JsonDocument.Parse(bytes.ToArray()) with :? JsonException -> reject 400 "invalid-request"
  let fields (root:JsonElement) =
    let field (name:string) =
      let mutable value = Unchecked.defaultof<JsonElement>
      if root.ValueKind<>JsonValueKind.Object || not(root.TryGetProperty(name,&value)) || value.ValueKind<>JsonValueKind.String then reject 400 "invalid-request"
      let text = value.GetString()
      if text.Length>10000 then reject 400 "report-field-too-long"
      text
    field "findings",field "impression"
  let mutate config authenticate (anti:IAntiforgery) sessionActive finalize id (ctx:HttpContext) = guarded(fun () ->
    if isNull ctx.Request.ContentType || not(ctx.Request.ContentType.StartsWith("application/json",StringComparison.OrdinalIgnoreCase)) || not(BrowserSecurity.isExpectedOrigin ctx) then reject 403 "csrf-rejected"
    // Match existing BFF validation order: session endpoint issues the token before
    // explicit cookie authentication populates HttpContext.User.
    try anti.ValidateRequestAsync(ctx).GetAwaiter().GetResult() with _ -> reject 403 "csrf-rejected"
    let actor = actorFor authenticate ctx
    if actor.Role<>Radiologist then reject 403 "forbidden"
    use payload = body ctx
    let submitted = if finalize then
                      if payload.RootElement.ValueKind<>JsonValueKind.Object || (payload.RootElement.EnumerateObject() |> Seq.isEmpty |> not) then reject 400 "invalid-request"
                      None
                    else Some(fields payload.RootElement)
    use conn = connect config
    use tx = conn.BeginTransaction()
    owned conn tx id actor
    active sessionActive ctx
    let current = read conn tx id
    let expected = precondition ctx
    if expected<>current.revision then reject 412 "stale-etag"
    if current.state="Final" then
      if not finalize then reject 409 "report-final"
      active sessionActive ctx
      tx.Commit()
      respond ctx current
    else
      if finalize && (current.revision=0L || String.IsNullOrWhiteSpace current.findings || String.IsNullOrWhiteSpace current.impression) then reject 400 "report-fields-required"
      let revision = if finalize then current.revision else current.revision+1L
      let values = ["id",box id;"actor",box actor.Subject;"revision",box revision]
      if finalize then
        use cmd = command conn tx "update case_reports set state='Final',author_subject_id=@actor,finalized_at=clock_timestamp(),updated_at=clock_timestamp() where case_id=@id and state='Draft' and revision=@revision" values
        if cmd.ExecuteNonQuery()<>1 then reject 412 "stale-etag"
      else
        let findings,impression = submitted.Value
        use cmd = command conn tx "insert into case_reports(case_id,state,revision,findings,impression,author_subject_id) values(@id,'Draft',@revision,@findings,@impression,@actor) on conflict(case_id) do update set revision=excluded.revision,findings=excluded.findings,impression=excluded.impression,author_subject_id=excluded.author_subject_id,updated_at=clock_timestamp() where case_reports.state='Draft' and case_reports.revision=@expected" (values@["findings",box findings;"impression",box impression;"expected",box expected])
        if cmd.ExecuteNonQuery()<>1 then reject 412 "stale-etag"
      use audit = command conn tx "insert into report_audit_events(event_id,case_id,clinic_id,actor_subject_id,action,report_revision,correlation_id) values(@event,@id,@clinic,@actor,@action,@revision,@correlation)" (values@["event",box(Guid.NewGuid());"clinic",box actor.Clinic;"action",box(if finalize then "report.finalized" else "report.draft_saved");"correlation",box ctx.TraceIdentifier])
      audit.ExecuteNonQuery() |> ignore
      let result = read conn tx id
      active sessionActive ctx
      tx.Commit()
      respond ctx result)
