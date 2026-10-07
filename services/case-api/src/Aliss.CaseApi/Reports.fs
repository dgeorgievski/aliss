namespace Aliss.CaseApi

open System
open System.IO
open System.Text
open System.Text.Json
open System.Globalization
open System.Buffers.Binary
open System.Security.Cryptography
open Microsoft.AspNetCore.Http
open Microsoft.AspNetCore.Antiforgery
open Microsoft.Extensions.Configuration
open Npgsql

type ReportDto = { caseId: Guid; state: string; revision: int64; findings: string; impression: string; authorSubjectId: string; finalizedAt: Nullable<DateTimeOffset>; versionNumber: Nullable<int64>; currentVersion: Nullable<int64>; predecessorVersion: Nullable<int64>; amendmentReason: string; hashFormat: string; contentSha256: string }
type ReportVersionDto = { versionNumber: int64; revision: int64; authorSubjectId: string; finalizedAt: DateTimeOffset; predecessorVersion: Nullable<int64>; amendmentReason: string; hashFormat: string; contentSha256: string }
exception ReportRejected of int * string

module Reports =
  let private reject status code = raise(ReportRejected(status,code))
  let private problem status code = Results.Problem(statusCode=Nullable status,title="Report request could not be completed",extensions=dict["code",box code])
  let private guarded action =
    try action() with
    | ReportRejected(status,code) -> problem status code
    | _ -> problem 503 "persistence-unavailable"
  let private utf8 = UTF8Encoding(false,true)
  let contentHash (findings:string) (impression:string) =
    use bytes = new MemoryStream()
    bytes.Write(Encoding.ASCII.GetBytes("aliss-report-content-v1\000"))
    for field in [findings;impression] do
      let encoded = utf8.GetBytes field
      let length = Array.zeroCreate<byte> 4
      BinaryPrimitives.WriteUInt32BigEndian(length.AsSpan(),uint32 encoded.Length)
      bytes.Write(length)
      bytes.Write(encoded)
    Convert.ToHexStringLower(SHA256.HashData(bytes.ToArray()))
  let private validText (text:string) =
    if text.Length>10000 then reject 400 "report-field-too-long"
    try utf8.GetByteCount(text) |> ignore with :? EncoderFallbackException -> reject 400 "invalid-request"
    text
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
  let private nullable (r:System.Data.Common.DbDataReader) index = if r.IsDBNull index then Nullable<int64>() else Nullable(r.GetInt64 index)
  let private text (r:System.Data.Common.DbDataReader) index = if r.IsDBNull index then null else r.GetString index
  let private head conn tx id =
    use cmd = command conn tx "select last_revision,current_version from case_report_heads where case_id=@id" ["id",box id]
    use r = cmd.ExecuteReader()
    if r.Read() then r.GetInt64 0,nullable r 1 else 0L,Nullable<int64>()
  let private empty id revision current = {caseId=id;state="Draft";revision=revision;findings="";impression="";authorSubjectId=null;finalizedAt=Nullable();versionNumber=Nullable();currentVersion=current;predecessorVersion=Nullable();amendmentReason=null;hashFormat=null;contentSha256=null}
  let private draft conn tx id revision current =
    use cmd = command conn tx "select revision,findings,impression,author_subject_id,predecessor_version,amendment_reason from case_report_drafts where case_id=@id" ["id",box id]
    use r = cmd.ExecuteReader()
    if r.Read() then Some {empty id revision current with revision=r.GetInt64 0;findings=r.GetString 1;impression=r.GetString 2;authorSubjectId=r.GetString 3;predecessorVersion=nullable r 4;amendmentReason=text r 5} else None
  let private final conn tx id current selector value =
    let sql = "select finalized_revision,findings,impression,author_subject_id,finalized_at,version_number,predecessor_version,amendment_reason,hash_format,content_sha256 from case_report_versions where case_id=@id and " + selector + "=@value"
    use cmd = command conn tx sql ["id",box id;"value",box value]
    use r = cmd.ExecuteReader()
    if r.Read() then Some {caseId=id;state="Final";revision=r.GetInt64 0;findings=r.GetString 1;impression=r.GetString 2;authorSubjectId=r.GetString 3;finalizedAt=Nullable(r.GetFieldValue<DateTimeOffset> 4);versionNumber=Nullable(r.GetInt64 5);currentVersion=current;predecessorVersion=nullable r 6;amendmentReason=text r 7;hashFormat=r.GetString 8;contentSha256=r.GetString 9} else None
  let private respond (ctx:HttpContext) (report:ReportDto) =
    ctx.Response.Headers.ETag <- $"\"{report.revision}\""
    Results.Ok report
  let getSelected config authenticate sessionActive id mode (ctx:HttpContext) = guarded(fun () ->
    let actor = actorFor authenticate ctx
    if mode=Some 0L && actor.Role<>Radiologist then reject 403 "forbidden"
    use conn = connect config
    use tx = conn.BeginTransaction()
    owned conn tx id actor
    active sessionActive ctx
    let revision,current = head conn tx id
    let report =
      match mode with
      | Some 0L -> draft conn tx id revision current |> Option.defaultWith(fun () -> reject 404 "report-not-available")
      | Some version -> if version<1L then reject 400 "invalid-request" else final conn tx id current "version_number" version |> Option.defaultWith(fun () -> reject 404 "report-not-available")
      | None when current.HasValue -> final conn tx id current "version_number" current.Value |> Option.defaultWith(fun () -> reject 404 "report-not-available")
      | None when actor.Role=Radiologist -> draft conn tx id revision current |> Option.defaultValue(empty id revision current)
      | _ -> reject 404 "report-not-available"
    active sessionActive ctx
    tx.Commit()
    respond ctx report)
  let get config authenticate sessionActive id ctx = getSelected config authenticate sessionActive id None ctx
  let history config authenticate sessionActive id (ctx:HttpContext) = guarded(fun () ->
    let actor = actorFor authenticate ctx
    let query = ctx.Request.Query
    if query.Keys |> Seq.exists(fun key -> key<>"before") then reject 400 "invalid-request"
    let before = if query.ContainsKey "before" then
                   match Int64.TryParse(query["before"].ToString(),NumberStyles.None,CultureInfo.InvariantCulture) with
                   | true,value when value>0L -> value
                   | _ -> reject 400 "invalid-request"
                 else Int64.MaxValue
    use conn = connect config
    use tx = conn.BeginTransaction()
    owned conn tx id actor
    active sessionActive ctx
    let _,current = head conn tx id
    let items = ResizeArray<ReportVersionDto>()
    use cmd = command conn tx "select version_number,finalized_revision,author_subject_id,finalized_at,predecessor_version,amendment_reason,hash_format,content_sha256 from case_report_versions where case_id=@id and version_number<@before order by version_number desc limit 51" ["id",box id;"before",box before]
    use r = cmd.ExecuteReader()
    while r.Read() do items.Add {versionNumber=r.GetInt64 0;revision=r.GetInt64 1;authorSubjectId=r.GetString 2;finalizedAt=r.GetFieldValue<DateTimeOffset> 3;predecessorVersion=nullable r 4;amendmentReason=text r 5;hashFormat=r.GetString 6;contentSha256=r.GetString 7}
    r.Close()
    let visible = items |> Seq.truncate 50 |> Seq.toArray
    let next = if items.Count>50 then Nullable(visible[49].versionNumber) else Nullable()
    active sessionActive ctx
    tx.Commit()
    Results.Ok {|items=visible;nextBefore=next;currentVersion=current|})
  let precondition (ctx:HttpContext) =
    let tag = ctx.Request.Headers.IfMatch.ToString()
    if tag="" then reject 428 "precondition-required"
    if tag.Length<3 || tag[0]<>'"' || tag[tag.Length-1]<>'"' then reject 400 "invalid-etag"
    match Int64.TryParse(tag.Substring(1,tag.Length-2),NumberStyles.None,CultureInfo.InvariantCulture) with
    | true,value when value>=0L -> value
    | _ -> reject 400 "invalid-etag"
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
  let private field (root:JsonElement) (name:string) =
    let mutable value = Unchecked.defaultof<JsonElement>
    if root.ValueKind<>JsonValueKind.Object || not(root.TryGetProperty(name,&value)) || value.ValueKind<>JsonValueKind.String then reject 400 "invalid-request"
    try value.GetString() |> validText with :? InvalidOperationException -> reject 400 "invalid-request"
  let fields root = field root "findings",field root "impression"
  let private mutationActor authenticate (anti:IAntiforgery) (ctx:HttpContext) =
    if isNull ctx.Request.ContentType || not(ctx.Request.ContentType.StartsWith("application/json",StringComparison.OrdinalIgnoreCase)) || not(BrowserSecurity.isExpectedOrigin ctx) then reject 403 "csrf-rejected"
    try anti.ValidateRequestAsync(ctx).GetAwaiter().GetResult() with _ -> reject 403 "csrf-rejected"
    let actor = actorFor authenticate ctx
    if actor.Role<>Radiologist then reject 403 "forbidden"
    actor
  let private audit conn tx id (actor:Identity) revision (version:Nullable<int64>) (predecessor:Nullable<int64>) action (ctx:HttpContext) =
    use cmd = command conn tx "insert into report_audit_events(event_id,case_id,clinic_id,actor_subject_id,action,report_revision,report_version,predecessor_version,correlation_id) values(@event,@id,@clinic,@actor,@action,@revision,@version,@predecessor,@correlation)" ["event",box(Guid.NewGuid());"id",box id;"clinic",box actor.Clinic;"actor",box actor.Subject;"action",box action;"revision",box revision;"version",(if version.HasValue then box version.Value else box DBNull.Value);"predecessor",(if predecessor.HasValue then box predecessor.Value else box DBNull.Value);"correlation",box ctx.TraceIdentifier]
    cmd.ExecuteNonQuery() |> ignore
  let private ensureHead conn tx id =
    use cmd = command conn tx "insert into case_report_heads(case_id,last_revision) values(@id,0) on conflict do nothing" ["id",box id]
    cmd.ExecuteNonQuery() |> ignore
  let beginAmendment config authenticate anti sessionActive id (ctx:HttpContext) = guarded(fun () ->
    let actor = mutationActor authenticate anti ctx
    use payload = body ctx
    let reason = field payload.RootElement "reason"
    if String.IsNullOrWhiteSpace reason then reject 400 "amendment-reason-required"
    use conn = connect config
    use tx = conn.BeginTransaction()
    owned conn tx id actor
    active sessionActive ctx
    let revision,current = head conn tx id
    if not current.HasValue then reject 409 "report-not-final"
    let previous = final conn tx id current "version_number" current.Value |> Option.defaultWith(fun () -> reject 409 "report-not-final")
    if precondition ctx<>previous.revision then reject 412 "stale-etag"
    if (draft conn tx id revision current).IsSome then reject 409 "amendment-draft-exists"
    let next = revision+1L
    use create = command conn tx "insert into case_report_drafts(case_id,revision,findings,impression,author_subject_id,predecessor_version,amendment_reason) values(@id,@revision,@findings,@impression,@actor,@predecessor,@reason); update case_report_heads set last_revision=@revision where case_id=@id" ["id",box id;"revision",box next;"findings",box previous.findings;"impression",box previous.impression;"actor",box actor.Subject;"predecessor",box current.Value;"reason",box reason]
    create.ExecuteNonQuery() |> ignore
    audit conn tx id actor next (Nullable()) current "report.amendment_started" ctx
    let result = (draft conn tx id next current).Value
    active sessionActive ctx
    tx.Commit()
    respond ctx result)
  let mutate config authenticate anti sessionActive finalize id (ctx:HttpContext) = guarded(fun () ->
    let actor = mutationActor authenticate anti ctx
    use payload = body ctx
    let submitted = if finalize then
                      if payload.RootElement.ValueKind<>JsonValueKind.Object || (payload.RootElement.EnumerateObject() |> Seq.isEmpty |> not) then reject 400 "invalid-request"
                      None
                    else Some(fields payload.RootElement)
    use conn = connect config
    use tx = conn.BeginTransaction()
    owned conn tx id actor
    active sessionActive ctx
    let revision,current = head conn tx id
    let expected = precondition ctx
    let retried = if finalize then final conn tx id current "finalized_revision" expected else None
    let result =
      match retried with
      | Some report -> report
      | None ->
        let existing = draft conn tx id revision current
        if existing.IsNone && current.HasValue then reject 409 "report-final"
        let saved = existing |> Option.defaultValue(empty id revision current)
        if expected<>saved.revision then reject 412 "stale-etag"
        ensureHead conn tx id
        if finalize then
          if existing.IsNone || String.IsNullOrWhiteSpace saved.findings || String.IsNullOrWhiteSpace saved.impression then reject 400 "report-fields-required"
          if saved.predecessorVersion<>current then reject 412 "stale-etag"
          let version = if current.HasValue then current.Value+1L else 1L
          let hash = contentHash saved.findings saved.impression
          use create = command conn tx "insert into case_report_versions(case_id,version_number,finalized_revision,findings,impression,author_subject_id,finalized_at,predecessor_version,amendment_reason,hash_format,content_sha256) select case_id,@version,revision,findings,impression,@actor,clock_timestamp(),predecessor_version,amendment_reason,'aliss-report-content-v1',@hash from case_report_drafts where case_id=@id; update case_report_heads set current_version=@version where case_id=@id; delete from case_report_drafts where case_id=@id" ["id",box id;"version",box version;"actor",box actor.Subject;"hash",box hash]
          create.ExecuteNonQuery() |> ignore
          audit conn tx id actor saved.revision (Nullable version) current "report.finalized" ctx
          (final conn tx id (Nullable version) "version_number" version).Value
        else
          let findings,impression = submitted.Value
          let next = revision+1L
          use save = command conn tx "insert into case_report_drafts(case_id,revision,findings,impression,author_subject_id) values(@id,@revision,@findings,@impression,@actor) on conflict(case_id) do update set revision=excluded.revision,findings=excluded.findings,impression=excluded.impression,author_subject_id=excluded.author_subject_id,updated_at=clock_timestamp(); update case_report_heads set last_revision=@revision where case_id=@id" ["id",box id;"revision",box next;"findings",box findings;"impression",box impression;"actor",box actor.Subject]
          save.ExecuteNonQuery() |> ignore
          audit conn tx id actor next (Nullable()) saved.predecessorVersion "report.draft_saved" ctx
          (draft conn tx id next current).Value
    active sessionActive ctx
    tx.Commit()
    respond ctx result)
