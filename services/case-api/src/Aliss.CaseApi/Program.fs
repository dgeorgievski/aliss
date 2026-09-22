namespace Aliss.CaseApi

open System
open System.Data
open System.Security.Claims
open System.Threading.Tasks
open Microsoft.AspNetCore.Builder
open Microsoft.AspNetCore.Http
open Microsoft.AspNetCore.Authentication.JwtBearer
open Microsoft.Extensions.DependencyInjection
open Microsoft.Extensions.Configuration
open Npgsql

type CreateCaseDto = { studyUid: string }
type AssignDto = { radiologistSubjectId: string }

module Program =
  let problem status code (ctx: HttpContext) =
    Results.Problem(statusCode = status, title = "Request could not be completed", extensions = dict [ "code", box code; "correlationId", box ctx.TraceIdentifier ])

  let identity (ctx: HttpContext) =
    let p = ctx.User
    if not p.Identity.IsAuthenticated then Result.Error "unauthenticated" else
      let sub = p.FindFirstValue "sub" |> Option.ofObj
      let clinics = p.FindAll "clinic" |> Seq.map _.Value |> Seq.distinct |> Seq.toList
      let roles = p.FindAll "role" |> Seq.map _.Value |> Seq.distinct |> Seq.toList
      match sub, clinics, roles with
      | Some s, [clinic], [role] ->
        match Domain.parseRole role with Some r when s.Length <= 128 && clinic.Length <= 64 -> Result.Ok { Subject=s; Clinic=clinic; Role=r } | _ -> Result.Error "invalid-claims"
      | _ -> Result.Error "invalid-claims"

  let openConn (config: IConfiguration) =
    let c = new NpgsqlConnection(config.GetConnectionString "cases")
    c.Open()
    c

  let addAudit (tx: NpgsqlTransaction) clinic caseId actor action outcome version =
    task {
      use cmd = new NpgsqlCommand("insert into audit_events(event_id, clinic_id, case_id, actor_subject_id, action, outcome, case_version, correlation_id) values (@id,@clinic,@case,@actor,@action,@outcome,@version,@correlation)", tx.Connection, tx)
      cmd.Parameters.AddWithValue("id", Guid.NewGuid()) |> ignore
      cmd.Parameters.AddWithValue("clinic", clinic) |> ignore
      cmd.Parameters.AddWithValue("case", caseId) |> ignore
      cmd.Parameters.AddWithValue("actor", actor) |> ignore
      cmd.Parameters.AddWithValue("action", action) |> ignore
      cmd.Parameters.AddWithValue("outcome", outcome) |> ignore
      cmd.Parameters.AddWithValue("version", version) |> ignore
      cmd.Parameters.AddWithValue("correlation", Guid.NewGuid().ToString("N")) |> ignore
      let! _ = cmd.ExecuteNonQueryAsync()
      return ()
    }

  let private caseFromReader (r: IDataRecord) =
    let assignee = if r.IsDBNull 3 then None else Some (r.GetString 3)
    let state = if r.GetString 2 = "assigned" then Assigned assignee.Value else AwaitingAssignment
    { Id=r.GetGuid 0; Clinic=r.GetString 1; StudyUid=r.GetString 4; State=state; Creator=r.GetString 5; Version=r.GetInt64 6 }

  [<EntryPoint>]
  let main args =
    let builder = WebApplication.CreateBuilder args
    builder.Services.AddHealthChecks() |> ignore
    builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(fun o ->
      o.MapInboundClaims <- false
      o.Authority <- builder.Configuration.["Oidc:Authority"]
      o.Audience <- builder.Configuration.["Oidc:Audience"]
      o.RequireHttpsMetadata <- false
      o.TokenValidationParameters.NameClaimType <- "sub"
      o.TokenValidationParameters.RoleClaimType <- "role") |> ignore
    builder.Services.AddAuthorization() |> ignore
    let app = builder.Build()
    app.UseAuthentication(); app.UseAuthorization()
    app.MapHealthChecks "/health/live" |> ignore
    app.MapHealthChecks "/health/ready" |> ignore
    app.MapPost("/api/cases", Func<HttpContext, CreateCaseDto, IResult>(fun ctx dto ->
      match identity ctx with
      | Error _ -> problem 401 "invalid-identity" ctx
      | Ok actor when actor.Role <> ClinicUser -> problem 403 "forbidden" ctx
      | Ok _ when not (Domain.validateStudyUid dto.studyUid) -> problem 400 "invalid-study-uid" ctx
      | Ok actor ->
        use conn = openConn app.Configuration
        use tx = conn.BeginTransaction()
        let id = Guid.NewGuid()
        use cmd = new NpgsqlCommand("insert into cases(case_id,clinic_id,study_uid,state,created_by_subject_id,version) values (@id,@clinic,@uid,'awaiting_assignment',@creator,1) on conflict (clinic_id,study_uid) do nothing", conn, tx)
        cmd.Parameters.AddWithValue("id",id)|>ignore; cmd.Parameters.AddWithValue("clinic",actor.Clinic)|>ignore; cmd.Parameters.AddWithValue("uid",dto.studyUid)|>ignore; cmd.Parameters.AddWithValue("creator",actor.Subject)|>ignore
        if cmd.ExecuteNonQuery() = 0 then
          tx.Rollback()
          problem 409 "duplicate-case" ctx
        else
          addAudit tx actor.Clinic id actor.Subject "case.created" "success" 1L |> Task.WaitAll
          tx.Commit()
          Results.Created($"/api/cases/{id}", {| caseId=id; state="AwaitingAssignment"; version=1 |}) :> IResult
      )) |> ignore
    app.MapGet("/api/cases", Func<HttpContext, IResult>(fun ctx ->
      match identity ctx with
      | Ok actor when actor.Role = Dispatcher ->
        use conn = openConn app.Configuration
        use cmd = new NpgsqlCommand("select case_id,version from cases where clinic_id=@clinic and state='awaiting_assignment' order by created_at,case_id limit 50", conn)
        cmd.Parameters.AddWithValue("clinic",actor.Clinic)|>ignore
        use r = cmd.ExecuteReader()
        let rows = ResizeArray<_>()
        while r.Read() do
          rows.Add({|caseId=r.GetGuid 0; version=r.GetInt64 1; state="AwaitingAssignment"|})
        Results.Ok(rows) :> IResult
      | Ok _ -> problem 403 "forbidden" ctx
      | Error _ -> problem 401 "invalid-identity" ctx)) |> ignore
    app.MapPut("/api/cases/{caseId:guid}/assignment", Func<HttpContext, Guid, AssignDto, IResult>(fun ctx caseId dto ->
      let tag=ctx.Request.Headers.IfMatch.ToString()
      let version = match Int64.TryParse(tag.Trim('"')) with true,v -> Some v | _ -> None
      match identity ctx, tag, version with
      | _, "", _ -> problem 428 "precondition-required" ctx
      | _, _, None -> problem 400 "invalid-etag" ctx
      | Ok actor, _, Some expected when actor.Role = Dispatcher ->
        try
          use conn = openConn app.Configuration
          use tx = conn.BeginTransaction()
          use eligible = new NpgsqlCommand("select 1 from assignment_directory where subject_id=@s and clinic_id=@c and active=true and role='radiologist'",conn,tx)
          eligible.Parameters.AddWithValue("s",dto.radiologistSubjectId)|>ignore; eligible.Parameters.AddWithValue("c",actor.Clinic)|>ignore
          if eligible.ExecuteScalar() = null then
            tx.Rollback()
            problem 403 "invalid-assignment-target" ctx
          else
            use cmd=new NpgsqlCommand("update cases set state='assigned',assigned_radiologist_subject_id=@assignee,version=version+1,updated_at=now() where case_id=@id and clinic_id=@clinic and state='awaiting_assignment' and version=@version",conn,tx)
            cmd.Parameters.AddWithValue("id",caseId)|>ignore
            cmd.Parameters.AddWithValue("clinic",actor.Clinic)|>ignore
            cmd.Parameters.AddWithValue("assignee",dto.radiologistSubjectId)|>ignore
            cmd.Parameters.AddWithValue("version",expected)|>ignore
            if cmd.ExecuteNonQuery()=1 then
              addAudit tx actor.Clinic caseId actor.Subject "case.assigned" "success" (expected+1L)|>Task.WaitAll
              tx.Commit()
              ctx.Response.Headers.ETag <- $"\"{expected+1L}\""
              Results.NoContent() :> IResult
            else
              tx.Rollback()
              use check=new NpgsqlCommand("select version,state from cases where case_id=@id and clinic_id=@clinic",conn)
              check.Parameters.AddWithValue("id",caseId)|>ignore
              check.Parameters.AddWithValue("clinic",actor.Clinic)|>ignore
              use r=check.ExecuteReader()
              if not(r.Read()) then problem 404 "case-not-found" ctx elif r.GetString(1)<>"awaiting_assignment" then problem 409 "invalid-transition" ctx else problem 412 "stale-etag" ctx
        with _ -> problem 503 "persistence-unavailable" ctx
      | Ok _, _, _ -> problem 403 "forbidden" ctx
      | Error _, _, _ -> problem 401 "invalid-identity" ctx)) |> ignore
    app.MapGet("/api/cases/{caseId:guid}", Func<HttpContext, Guid, IResult>(fun ctx caseId ->
      match identity ctx with
      | Ok actor ->
        try
          use conn=openConn app.Configuration
          use cmd=new NpgsqlCommand("select case_id,clinic_id,state,assigned_radiologist_subject_id,study_uid,created_by_subject_id,version from cases where case_id=@id and clinic_id=@clinic",conn)
          cmd.Parameters.AddWithValue("id",caseId)|>ignore;cmd.Parameters.AddWithValue("clinic",actor.Clinic)|>ignore
          use r=cmd.ExecuteReader()
          if not(r.Read()) then problem 404 "case-not-found" ctx else
            let c=caseFromReader r
            match actor.Role,c.State with
            | Radiologist,Assigned a when a=actor.Subject -> Results.Ok({|caseId=c.Id; state="Assigned"; version=c.Version|}) :> IResult
            | _ -> problem 403 "forbidden" ctx
        with _ -> problem 503 "persistence-unavailable" ctx
      | Error _ -> problem 401 "invalid-identity" ctx)) |> ignore
    app.Run(); 0
