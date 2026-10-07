namespace Aliss.CaseApi

open System
open System.Data
open System.Net.Http
open System.Security.Claims
open System.Threading.Tasks
open Microsoft.AspNetCore.Antiforgery
open Microsoft.AspNetCore.Authentication
open Microsoft.AspNetCore.Authentication.Cookies
open Microsoft.AspNetCore.Authentication.JwtBearer
open Microsoft.AspNetCore.Authentication.OpenIdConnect
open Microsoft.AspNetCore.DataProtection
open Microsoft.AspNetCore.Builder
open Microsoft.AspNetCore.Hosting
open Microsoft.AspNetCore.Http
open Microsoft.Extensions.Configuration
open Microsoft.Extensions.DependencyInjection
open Microsoft.Extensions.Hosting
open Microsoft.IdentityModel.Protocols.OpenIdConnect
open Microsoft.IdentityModel.Tokens
open Npgsql

type CreateCaseDto = { studyUid: string; demoStudyId: string }
exception CatalogUnavailable

type AssignDto = { radiologistSubjectId: string }

module Program =
  let portalScheme = "PortalCookie"
  let bearerScheme = JwtBearerDefaults.AuthenticationScheme
  let oidcScheme = OpenIdConnectDefaults.AuthenticationScheme

  let problem (status: int) code (ctx: HttpContext) =
    Results.Problem(statusCode = Nullable status, title = "Request could not be completed", extensions = dict [ "code", box code; "correlationId", box ctx.TraceIdentifier ])

  let identityFromPrincipal (principal: ClaimsPrincipal) =
    if isNull principal || isNull principal.Identity || not principal.Identity.IsAuthenticated then Error "unauthenticated" else
      let subject = principal.FindFirstValue "sub" |> Option.ofObj
      let clinics = principal.FindAll "clinic" |> Seq.map _.Value |> Seq.distinct |> Seq.toList
      let roles = principal.FindAll "role" |> Seq.map _.Value |> Seq.distinct |> Seq.toList
      match subject, clinics, roles with
      | Some value, [ clinic ], [ role ] ->
        match Domain.parseRole role with
        | Some parsed when value.Length > 0 && value.Length <= 128 && clinic.Length > 0 && clinic.Length <= 64 -> Ok { Subject = value; Clinic = clinic; Role = parsed }
        | _ -> Error "invalid-claims"
      | _ -> Error "invalid-claims"

  let authenticate scheme (ctx: HttpContext) =
    let result = ctx.AuthenticateAsync(scheme).GetAwaiter().GetResult()
    if result.Succeeded then
      ctx.User <- result.Principal
      identityFromPrincipal result.Principal
    else Error "unauthenticated"

  let openConn (config: IConfiguration) =
    let connection = new NpgsqlConnection(config.GetConnectionString "cases")
    connection.Open()
    connection

  let addAudit (tx: NpgsqlTransaction) clinic caseId actor action outcome version correlationId =
    use command = new NpgsqlCommand("insert into audit_events(event_id, clinic_id, case_id, actor_subject_id, action, outcome, case_version, correlation_id) values (@id,@clinic,@case,@actor,@action,@outcome,@version,@correlation)", tx.Connection, tx)
    command.Parameters.AddWithValue("id", Guid.NewGuid()) |> ignore
    command.Parameters.AddWithValue("clinic", clinic) |> ignore
    command.Parameters.AddWithValue("case", caseId) |> ignore
    command.Parameters.AddWithValue("actor", actor) |> ignore
    command.Parameters.AddWithValue("action", action) |> ignore
    command.Parameters.AddWithValue("outcome", outcome) |> ignore
    command.Parameters.AddWithValue("version", version) |> ignore
    command.Parameters.AddWithValue("correlation", correlationId) |> ignore
    command.ExecuteNonQuery() |> ignore

  let private caseFromReader (reader: IDataRecord) =
    let assignee = if reader.IsDBNull 3 then None else Some(reader.GetString 3)
    let state = if reader.GetString 2 = "assigned" then Assigned assignee.Value else AwaitingAssignment
    { Id = reader.GetGuid 0; Clinic = reader.GetString 1; StudyUid = reader.GetString 4; State = state; Creator = reader.GetString 5; Version = reader.GetInt64 6 }

  let tryReadJson<'T> (ctx: HttpContext) =
    try
      let value = ctx.Request.ReadFromJsonAsync<'T>().GetAwaiter().GetResult()
      if isNull (box value) then None else Some value
    with _ -> None

  let validMutationRequest (antiforgery: IAntiforgery) (ctx: HttpContext) =
    not (isNull ctx.Request.ContentType)
    && ctx.Request.ContentType.StartsWith("application/json", StringComparison.OrdinalIgnoreCase)
    && BrowserSecurity.isExpectedOrigin ctx
    && (try antiforgery.ValidateRequestAsync(ctx).GetAwaiter().GetResult(); true with _ -> false)

  let validFormRequest (antiforgery: IAntiforgery) (ctx: HttpContext) =
    not (isNull ctx.Request.ContentType)
    && ctx.Request.ContentType.StartsWith("application/x-www-form-urlencoded", StringComparison.OrdinalIgnoreCase)
    && BrowserSecurity.isExpectedOrigin ctx
    && (try antiforgery.ValidateRequestAsync(ctx).GetAwaiter().GetResult(); true with _ -> false)

  let parseLimit (ctx: HttpContext) =
    let raw = ctx.Request.Query.["limit"].ToString()
    if String.IsNullOrEmpty raw then Some 25
    else match Int32.TryParse raw with | true, value when value >= 1 && value <= 50 -> Some value | _ -> None

  let private roleName = function
    | ClinicUser -> "clinic-user" | Dispatcher -> "dispatcher" | Radiologist -> "radiologist" | Administrator -> "administrator"

  let tryCursor (codec: CursorCodec) operation (actor: Identity) (ctx: HttpContext) =
    let raw = ctx.Request.Query.["cursor"].ToString()
    if String.IsNullOrEmpty raw then Ok None
    else match codec.TryDecode(raw, operation, actor.Clinic, actor.Subject, roleName actor.Role) with | Some position -> Ok(Some position) | None -> Error()

  let cursor (codec: CursorCodec) operation (actor: Identity) position =
    codec.Encode { operation = operation; clinic = actor.Clinic; subject = actor.Subject; role = roleName actor.Role; position = position; issuedAt = DateTimeOffset.UtcNow.ToUnixTimeSeconds() }

  let createCase config scheme antiforgery isBff (ctx: HttpContext) =
    if isBff && not (validMutationRequest antiforgery ctx) then problem 403 "csrf-rejected" ctx else
    match authenticate scheme ctx with
    | Error _ -> problem 401 (if isBff then "session-expired" else "invalid-identity") ctx
    | Ok actor when actor.Role <> ClinicUser -> problem 403 "forbidden" ctx
    | Ok actor ->
      match tryReadJson<CreateCaseDto> ctx with
      | None -> problem 400 "invalid-request" ctx
      | Some dto when Domain.caseStudySource isBff dto.studyUid dto.demoStudyId |> Result.isError ->
        let code = match Domain.caseStudySource isBff dto.studyUid dto.demoStudyId with Error value -> value | Ok _ -> "invalid-study-source"
        problem 400 code ctx
      | Some dto ->
        try
          use connection = openConn config
          use transaction = connection.BeginTransaction()
          use serialization = new NpgsqlCommand("select pg_advisory_xact_lock(@key)", connection, transaction)
          serialization.Parameters.AddWithValue("key", Uploads.lockKey) |> ignore
          serialization.ExecuteNonQuery() |> ignore
          let mutable studyUid = dto.studyUid
          let mutable catalogId: Guid option = None
          if not (String.IsNullOrEmpty dto.demoStudyId) then
            let id = Guid.Parse dto.demoStudyId
            use catalog = new NpgsqlCommand("select study_uid from demo_studies where catalog_id=@id and clinic_id=@clinic and ready for share", connection, transaction)
            catalog.Parameters.AddWithValue("id", id) |> ignore
            catalog.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
            let resolved = catalog.ExecuteScalar()
            if isNull resolved then raise CatalogUnavailable
            studyUid <- string resolved
            catalogId <- Some id
          if catalogId.IsNone then
            use reserved = new NpgsqlCommand("select 1 from upload_uid_claims where uid=@uid", connection, transaction)
            reserved.Parameters.AddWithValue("uid", studyUid) |> ignore
            if not (isNull(reserved.ExecuteScalar())) then raise CatalogUnavailable
          let caseId = Guid.NewGuid()
          use command = new NpgsqlCommand("insert into cases(case_id,clinic_id,study_uid,demo_study_id,state,created_by_subject_id,version) values (@id,@clinic,@uid,@catalog,'awaiting_assignment',@creator,1) on conflict (clinic_id,study_uid) do nothing", connection, transaction)
          command.Parameters.Add("catalog", NpgsqlTypes.NpgsqlDbType.Uuid).Value <- match catalogId with Some id -> box id | None -> box DBNull.Value
          command.Parameters.AddWithValue("id", caseId) |> ignore
          command.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
          command.Parameters.AddWithValue("uid", studyUid) |> ignore
          command.Parameters.AddWithValue("creator", actor.Subject) |> ignore
          if command.ExecuteNonQuery() = 0 then
            transaction.Rollback()
            problem 409 "duplicate-case" ctx
          else
            addAudit transaction actor.Clinic caseId actor.Subject "case.created" "success" 1L ctx.TraceIdentifier
            transaction.Commit()
            Results.Created($"/bff/cases/{caseId}", {| caseId = caseId; state = "AwaitingAssignment"; version = 1L |})
        with
        | CatalogUnavailable -> problem 404 "not-found" ctx
        | _ -> problem 503 "persistence-unavailable" ctx

  let caseImages (config: IConfiguration) sessionActive (caseId: Guid) (ctx: HttpContext) =
    task {
      match authenticate portalScheme ctx with
      | Error _ -> return problem 401 "session-expired" ctx
      | Ok actor ->
        try
          use cancellation = System.Threading.CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted)
          cancellation.CancelAfter(TimeSpan.FromSeconds 5.)
          use connection = new NpgsqlConnection(config.GetConnectionString "cases")
          do! connection.OpenAsync cancellation.Token
          use command = new NpgsqlCommand("select d.study_uid from cases c join demo_studies d on d.catalog_id=c.demo_study_id and d.clinic_id=c.clinic_id and d.study_uid=c.study_uid where c.case_id=@id and c.clinic_id=@clinic and c.state='assigned' and c.assigned_radiologist_subject_id=@actor and d.ready", connection)
          command.CommandTimeout <- 3
          command.Parameters.AddWithValue("id", caseId) |> ignore
          command.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
          command.Parameters.AddWithValue("actor", actor.Subject) |> ignore
          let! study = command.ExecuteScalarAsync cancellation.Token
          let allowed = actor.Role = Radiologist && not (isNull study)
          let! audited = Imaging.auditDecision connection actor caseId Imaging.Metadata allowed cancellation.Token
          if not allowed then return problem 404 "not-found" ctx
          elif not audited then return problem 503 "image-audit-unavailable" ctx
          elif not (sessionActive ctx) then return problem 401 "session-expired" ctx
          else return Results.Ok({| studyUid = string study |})
        with _ -> return problem 503 "persistence-unavailable" ctx
    }

  let demoStudies config (ctx: HttpContext) =
    match authenticate portalScheme ctx with
    | Error _ -> problem 401 "session-expired" ctx
    | Ok actor when actor.Role <> ClinicUser -> problem 403 "forbidden" ctx
    | Ok actor ->
      try
        use connection = openConn config
        use command = new NpgsqlCommand("select catalog_id,display_label from demo_studies d where clinic_id=@clinic and ready and not exists(select 1 from cases c where c.clinic_id=d.clinic_id and c.study_uid=d.study_uid) order by catalog_id limit 64", connection)
        command.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
        use reader = command.ExecuteReader()
        let rows = ResizeArray<_>()
        while reader.Read() do rows.Add({| demoStudyId = reader.GetGuid 0; label = reader.GetString 1 |})
        Results.Ok({| items = rows.ToArray() |})
      with _ -> problem 503 "persistence-unavailable" ctx

  let awaitingCases config codec scheme (ctx: HttpContext) =
    match authenticate scheme ctx with
    | Error _ -> problem 401 (if scheme = portalScheme then "session-expired" else "invalid-identity") ctx
    | Ok actor when actor.Role <> Dispatcher -> problem 403 "forbidden" ctx
    | Ok actor ->
      match parseLimit ctx, tryCursor codec "awaiting-cases" actor ctx with
      | None, _ -> problem 400 "invalid-limit" ctx
      | _, Error _ -> problem 400 "invalid-cursor" ctx
      | Some limit, Ok position ->
        try
          let afterTime, afterId =
            match position with
            | Some value -> match value.Split('|') with | [| timestamp; caseId |] -> DateTimeOffset.Parse(timestamp), Guid.Parse(caseId) | _ -> raise (FormatException())
            | None -> DateTimeOffset.MinValue, Guid.Empty
          use connection = openConn config
          use command = new NpgsqlCommand("select case_id,version,created_at from cases where clinic_id=@clinic and state='awaiting_assignment' and (created_at,case_id)>(@after,@after_id) order by created_at,case_id limit @take", connection)
          command.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
          command.Parameters.AddWithValue("after", afterTime) |> ignore
          command.Parameters.AddWithValue("after_id", afterId) |> ignore
          command.Parameters.AddWithValue("take", limit + 1) |> ignore
          use reader = command.ExecuteReader()
          let rows = ResizeArray<Guid * int64 * DateTimeOffset>()
          while reader.Read() do rows.Add((reader.GetGuid 0, reader.GetInt64 1, reader.GetFieldValue<DateTimeOffset> 2))
          let visible = rows |> Seq.truncate limit |> Seq.toArray
          let next =
            if rows.Count > limit then
              let caseId, _, createdAt = visible[visible.Length - 1]
              Some(cursor codec "awaiting-cases" actor ($"{createdAt:O}|{caseId}"))
            else None
          Results.Ok({| items = visible |> Array.map (fun (caseId, version, _) -> {| caseId = caseId; state = "AwaitingAssignment"; version = version |}); nextCursor = next |})
        with
        | :? FormatException -> problem 400 "invalid-cursor" ctx
        | _ -> problem 503 "persistence-unavailable" ctx

  let assignmentTargets config codec scheme (ctx: HttpContext) =
    match authenticate scheme ctx with
    | Error _ -> problem 401 (if scheme = portalScheme then "session-expired" else "invalid-identity") ctx
    | Ok actor when actor.Role <> Dispatcher -> problem 403 "forbidden" ctx
    | Ok actor ->
      match parseLimit ctx, tryCursor codec "assignment-targets" actor ctx with
      | None, _ -> problem 400 "invalid-limit" ctx
      | _, Error _ -> problem 400 "invalid-cursor" ctx
      | Some limit, Ok position ->
        try
          let afterLabel, afterSubject =
            match position with
            | Some value -> match value.Split('|') with | [| label; subject |] -> label, subject | _ -> raise (FormatException())
            | None -> "", ""
          use connection = openConn config
          use command = new NpgsqlCommand("select subject_id,display_label from assignment_directory where clinic_id=@clinic and active=true and role='radiologist' and (display_label,subject_id)>(@label,@subject) order by display_label,subject_id limit @take", connection)
          command.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
          command.Parameters.AddWithValue("label", afterLabel) |> ignore
          command.Parameters.AddWithValue("subject", afterSubject) |> ignore
          command.Parameters.AddWithValue("take", limit + 1) |> ignore
          use reader = command.ExecuteReader()
          let rows = ResizeArray<string * string>()
          while reader.Read() do rows.Add((reader.GetString 0, reader.GetString 1))
          let visible = rows |> Seq.truncate limit |> Seq.toArray
          let next = if rows.Count > limit then let subject, label = visible[visible.Length - 1] in Some(cursor codec "assignment-targets" actor ($"{label}|{subject}")) else None
          Results.Ok({| items = visible |> Array.map (fun (subjectId, displayLabel) -> {| subjectId = subjectId; displayLabel = displayLabel |}); nextCursor = next |})
        with
        | :? FormatException -> problem 400 "invalid-cursor" ctx
        | _ -> problem 503 "persistence-unavailable" ctx

  let assignedCases config codec scheme (ctx: HttpContext) =
    match authenticate scheme ctx with
    | Error _ -> problem 401 (if scheme = portalScheme then "session-expired" else "invalid-identity") ctx
    | Ok actor when actor.Role <> Radiologist -> problem 403 "forbidden" ctx
    | Ok actor ->
      match parseLimit ctx, tryCursor codec "assigned-cases" actor ctx with
      | None, _ -> problem 400 "invalid-limit" ctx
      | _, Error _ -> problem 400 "invalid-cursor" ctx
      | Some limit, Ok position ->
        try
          let afterTime, afterId =
            match position with
            | Some value -> match value.Split('|') with | [| timestamp; caseId |] -> DateTimeOffset.Parse(timestamp), Guid.Parse(caseId) | _ -> raise (FormatException())
            | None -> DateTimeOffset.MinValue, Guid.Empty
          use connection = openConn config
          use command = new NpgsqlCommand("select case_id,version,created_at from cases where clinic_id=@clinic and state='assigned' and assigned_radiologist_subject_id=@subject and (created_at,case_id)>(@after,@after_id) order by created_at,case_id limit @take", connection)
          command.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
          command.Parameters.AddWithValue("subject", actor.Subject) |> ignore
          command.Parameters.AddWithValue("after", afterTime) |> ignore
          command.Parameters.AddWithValue("after_id", afterId) |> ignore
          command.Parameters.AddWithValue("take", limit + 1) |> ignore
          use reader = command.ExecuteReader()
          let rows = ResizeArray<Guid * int64 * DateTimeOffset>()
          while reader.Read() do rows.Add((reader.GetGuid 0, reader.GetInt64 1, reader.GetFieldValue<DateTimeOffset> 2))
          let visible = rows |> Seq.truncate limit |> Seq.toArray
          let next = if rows.Count > limit then let caseId, _, createdAt = visible[visible.Length - 1] in Some(cursor codec "assigned-cases" actor ($"{createdAt:O}|{caseId}")) else None
          Results.Ok({| items = visible |> Array.map (fun (caseId, version, _) -> {| caseId = caseId; state = "Assigned"; version = version |}); nextCursor = next |})
        with
        | :? FormatException -> problem 400 "invalid-cursor" ctx
        | _ -> problem 503 "persistence-unavailable" ctx

  let clinicCases config codec scheme sessionActive (ctx: HttpContext) =
    match authenticate scheme ctx with
    | Error _ -> problem 401 (if scheme = portalScheme then "session-expired" else "invalid-identity") ctx
    | Ok actor when actor.Role <> ClinicUser -> problem 403 "forbidden" ctx
    | Ok actor ->
      match parseLimit ctx, tryCursor codec "clinic-cases" actor ctx with
      | None, _ -> problem 400 "invalid-limit" ctx
      | _, Error _ -> problem 400 "invalid-cursor" ctx
      | Some limit, Ok position ->
        try
          let afterTime, afterId =
            match position with
            | Some value -> match value.Split('|') with | [| timestamp; caseId |] -> DateTimeOffset.Parse(timestamp), Guid.Parse(caseId) | _ -> raise (FormatException())
            | None -> DateTimeOffset.MinValue, Guid.Empty
          use connection = openConn config
          use command = new NpgsqlCommand("select case_id,version,created_at,state,exists(select 1 from case_report_heads r where r.case_id=cases.case_id and r.current_version is not null) from cases where clinic_id=@clinic and (created_at,case_id)>(@after,@after_id) order by created_at,case_id limit @take", connection)
          command.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
          command.Parameters.AddWithValue("after", afterTime) |> ignore
          command.Parameters.AddWithValue("after_id", afterId) |> ignore
          command.Parameters.AddWithValue("take", limit + 1) |> ignore
          use reader = command.ExecuteReader()
          let rows = ResizeArray<Guid * int64 * DateTimeOffset * string * bool>()
          while reader.Read() do rows.Add((reader.GetGuid 0, reader.GetInt64 1, reader.GetFieldValue<DateTimeOffset> 2, reader.GetString 3, reader.GetBoolean 4))
          let visible = rows |> Seq.truncate limit |> Seq.toArray
          let next = if rows.Count > limit then let caseId, _, createdAt, _, _ = visible[visible.Length - 1] in Some(cursor codec "clinic-cases" actor ($"{createdAt:O}|{caseId}")) else None
          if not(sessionActive ctx) then problem 401 "session-expired" ctx else
          Results.Ok({| items = visible |> Array.map (fun (caseId, version, _, state, available) -> {| caseId = caseId; state = (if state="assigned" then "Assigned" else "AwaitingAssignment"); version = version; reportAvailable = available |}); nextCursor = next |})
        with
        | :? FormatException -> problem 400 "invalid-cursor" ctx
        | _ -> problem 503 "persistence-unavailable" ctx

  let assignCase config scheme antiforgery isBff caseId (ctx: HttpContext) =
    if isBff && not (validMutationRequest antiforgery ctx) then problem 403 "csrf-rejected" ctx else
    let tag = ctx.Request.Headers.IfMatch.ToString()
    let version = match Int64.TryParse(tag.Trim('"')) with | true, value when value > 0L -> Some value | _ -> None
    match authenticate scheme ctx, tag, version with
    | _, "", _ -> problem 428 "precondition-required" ctx
    | _, _, None -> problem 400 "invalid-etag" ctx
    | Error _, _, _ -> problem 401 (if isBff then "session-expired" else "invalid-identity") ctx
    | Ok actor, _, _ when actor.Role <> Dispatcher -> problem 403 "forbidden" ctx
    | Ok actor, _, Some expected ->
      match tryReadJson<AssignDto> ctx with
      | None -> problem 400 "invalid-request" ctx
      | Some dto ->
        try
          use connection = openConn config
          use transaction = connection.BeginTransaction(IsolationLevel.ReadCommitted)
          use eligible = new NpgsqlCommand("select 1 from assignment_directory where subject_id=@subject and clinic_id=@clinic and active=true and role='radiologist' for share", connection, transaction)
          eligible.Parameters.AddWithValue("subject", dto.radiologistSubjectId) |> ignore
          eligible.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
          if isNull (eligible.ExecuteScalar()) then
            transaction.Rollback()
            problem 403 "invalid-assignment-target" ctx
          else
            use command = new NpgsqlCommand("update cases set state='assigned',assigned_radiologist_subject_id=@assignee,version=version+1,updated_at=now() where case_id=@id and clinic_id=@clinic and state='awaiting_assignment' and version=@version", connection, transaction)
            command.Parameters.AddWithValue("id", caseId) |> ignore
            command.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
            command.Parameters.AddWithValue("assignee", dto.radiologistSubjectId) |> ignore
            command.Parameters.AddWithValue("version", expected) |> ignore
            if command.ExecuteNonQuery() = 1 then
              addAudit transaction actor.Clinic caseId actor.Subject "case.assigned" "success" (expected + 1L) ctx.TraceIdentifier
              transaction.Commit()
              ctx.Response.Headers.ETag <- $"\"{expected + 1L}\""
              Results.NoContent()
            else
              transaction.Rollback()
              use check = new NpgsqlCommand("select version,state from cases where case_id=@id and clinic_id=@clinic", connection)
              check.Parameters.AddWithValue("id", caseId) |> ignore
              check.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
              use reader = check.ExecuteReader()
              if not (reader.Read()) then problem 404 "case-not-found" ctx
              elif reader.GetString(1) <> "awaiting_assignment" then problem 409 "invalid-transition" ctx
              else problem 412 "stale-etag" ctx
        with _ -> problem 503 "persistence-unavailable" ctx

  let caseDetail config scheme caseId (ctx: HttpContext) =
    match authenticate scheme ctx with
    | Error _ -> problem 401 (if scheme = portalScheme then "session-expired" else "invalid-identity") ctx
    | Ok actor ->
      try
        use connection = openConn config
        use command = new NpgsqlCommand("select case_id,clinic_id,state,assigned_radiologist_subject_id,study_uid,created_by_subject_id,version from cases where case_id=@id and clinic_id=@clinic", connection)
        command.Parameters.AddWithValue("id", caseId) |> ignore
        command.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
        use reader = command.ExecuteReader()
        if not (reader.Read()) then problem 404 "case-not-found" ctx else
          let caseItem = caseFromReader reader
          match actor.Role, caseItem.State with
          | Radiologist, Assigned assignee when assignee = actor.Subject -> Results.Ok({| caseId = caseItem.Id; state = "Assigned"; version = caseItem.Version |})
          | _ -> problem 403 "forbidden" ctx
      with _ -> problem 503 "persistence-unavailable" ctx

  let settings (configuration: IConfiguration) = {
    PortalOrigin = configuration.["Browser:PortalOrigin"]
    KeycloakOrigin = configuration.["Browser:KeycloakOrigin"]
    PublicIssuer = configuration.["Browser:PublicIssuer"]
    InternalIssuer = configuration.["Browser:InternalIssuer"]
    ClientId = configuration.["Browser:ClientId"]
    ClientSecret = configuration.["Browser:ClientSecret"]
    CursorKey = configuration.["Browser:CursorKey"]
  }

  [<EntryPoint>]
  let main args =
    let builder = WebApplication.CreateBuilder args
    // Recovery waits for the existing 120-second upload deadline before capture.
    builder.Services.Configure<HostOptions>(fun (options: HostOptions) -> options.ShutdownTimeout <- TimeSpan.FromSeconds 150.) |> ignore
    builder.WebHost.ConfigureKestrel(fun options -> options.Limits.MaxRequestBodySize <- Nullable(64L * 1024L * 1024L + 65536L)) |> ignore
    let validated =
      match BrowserSecurity.validateSettings (builder.Environment.IsDevelopment()) (settings builder.Configuration) with
      | Ok value -> value
      | Error reason -> raise (InvalidOperationException reason)
    let ticketStore = BoundedTicketStore(128, TimeSpan.FromMinutes 15.0)
    let mutable stateFormat: ReferenceStateFormat option = None
    builder.Services.AddSingleton<BrowserSecuritySettings>(validated) |> ignore
    builder.Services.AddDataProtection() |> ignore
    let cursorCodec = CursorCodec(validated.CursorKey)

    builder.Services.AddHealthChecks() |> ignore
    builder.Services.AddAntiforgery(fun options ->
      options.Cookie.Name <- "aliss.portal.csrf"
      options.Cookie.HttpOnly <- true
      options.Cookie.IsEssential <- true
      options.Cookie.Path <- "/"
      options.Cookie.SameSite <- SameSiteMode.Strict
      options.Cookie.SecurePolicy <- CookieSecurePolicy.None
      options.HeaderName <- "X-CSRF-TOKEN"
      options.FormFieldName <- "__RequestVerificationToken") |> ignore

    let authentication = builder.Services.AddAuthentication()
    authentication.AddJwtBearer(bearerScheme, fun options ->
      options.MapInboundClaims <- false
      options.Authority <- validated.InternalIssuer
      options.Audience <- "aliss-case-api"
      options.RequireHttpsMetadata <- false
      options.TokenValidationParameters.ValidIssuer <- validated.PublicIssuer
      options.TokenValidationParameters.NameClaimType <- "sub"
      options.TokenValidationParameters.RoleClaimType <- "role") |> ignore
    authentication.AddCookie(portalScheme, fun options ->
      options.Cookie.Name <- "aliss.portal.session"
      options.Cookie.HttpOnly <- true
      options.Cookie.IsEssential <- true
      options.Cookie.Path <- "/"
      options.Cookie.SameSite <- SameSiteMode.Lax
      options.Cookie.SecurePolicy <- CookieSecurePolicy.None
      options.ExpireTimeSpan <- TimeSpan.FromMinutes 15.0
      options.SlidingExpiration <- false
      options.SessionStore <- ticketStore
      options.Events.OnRedirectToLogin <- fun context -> context.Response.StatusCode <- 401; Task.CompletedTask
      options.Events.OnRedirectToAccessDenied <- fun context -> context.Response.StatusCode <- 403; Task.CompletedTask) |> ignore
    authentication.AddOpenIdConnect(oidcScheme, fun options ->
      BrowserSecurity.configureLiteralClaims options
      options.SignInScheme <- portalScheme
      options.Authority <- validated.PublicIssuer
      options.MetadataAddress <- validated.PublicIssuer + "/.well-known/openid-configuration"
      options.RequireHttpsMetadata <- false
      options.ClientId <- validated.ClientId
      options.ClientSecret <- validated.ClientSecret
      options.ResponseType <- OpenIdConnectResponseType.Code
      options.ResponseMode <- OpenIdConnectResponseMode.Query
      options.UsePkce <- true
      options.PushedAuthorizationBehavior <- PushedAuthorizationBehavior.Disable
      options.SaveTokens <- false
      options.GetClaimsFromUserInfoEndpoint <- false
      options.CallbackPath <- PathString "/signin-oidc"
      options.SignedOutCallbackPath <- PathString "/signout-callback-oidc"
      options.SignedOutRedirectUri <- validated.PortalOrigin + "/signed-out"
      options.Scope.Clear()
      options.Scope.Add "openid"
      options.CorrelationCookie.Name <- "aliss.oidc.corr."
      options.CorrelationCookie.HttpOnly <- true
      options.CorrelationCookie.Path <- "/signin-oidc"
      options.CorrelationCookie.SameSite <- SameSiteMode.Lax
      options.CorrelationCookie.SecurePolicy <- CookieSecurePolicy.None
      options.CorrelationCookie.MaxAge <- Nullable(TimeSpan.FromMinutes 5.0)
      options.NonceCookie.Name <- "aliss.oidc.nonce."
      options.NonceCookie.HttpOnly <- true
      options.NonceCookie.Path <- "/signin-oidc"
      options.NonceCookie.SameSite <- SameSiteMode.Lax
      options.NonceCookie.SecurePolicy <- CookieSecurePolicy.None
      options.NonceCookie.MaxAge <- Nullable(TimeSpan.FromMinutes 5.0)
      options.Backchannel <- new HttpClient(new OidcBackchannelHandler(), disposeHandler = true)
      options.Backchannel.Timeout <- TimeSpan.FromSeconds 5.0
      options.TokenValidationParameters <- TokenValidationParameters(ValidateIssuer = true, ValidIssuer = validated.PublicIssuer, ValidateAudience = true, ValidAudience = validated.ClientId, ValidateLifetime = true, NameClaimType = "sub", RoleClaimType = "role")
      options.Events.OnRedirectToIdentityProvider <- fun context ->
        context.ProtocolMessage.RedirectUri <- validated.PortalOrigin + "/signin-oidc"
        context.ProtocolMessage.Prompt <- "login"
        Task.CompletedTask
      options.Events.OnRedirectToIdentityProviderForSignOut <- fun context ->
        // Tokens are deliberately not retained; Keycloak requires the fixed client
        // identifier to validate the post-logout URI without an id_token_hint.
        context.ProtocolMessage.ClientId <- validated.ClientId
        context.ProtocolMessage.PostLogoutRedirectUri <- validated.PortalOrigin + "/signout-callback-oidc"
        Task.CompletedTask
      options.Events.OnMessageReceived <- fun context ->
        if not (stateFormat.Value.IsKind(context.Properties, "login")) then
          context.Fail "Authentication response could not be completed."
        Task.CompletedTask
      options.Events.OnSignedOutCallbackRedirect <- fun context ->
        if not (stateFormat.Value.IsKind(context.Properties, "logout")) then
          context.HandleResponse()
          context.Response.Redirect(validated.PortalOrigin + "/error")
        Task.CompletedTask
      options.Events.OnTokenValidated <- fun context ->
        match identityFromPrincipal context.Principal with
        | Error _ -> context.Fail "Invalid identity contract."
        | Ok _ -> (context.Principal.Identity :?> ClaimsIdentity).AddClaim(Claim("session_epoch", BrowserSecurity.randomHandle()))
        Task.CompletedTask
      options.Events.OnRemoteFailure <- fun context ->
        context.HandleResponse()
        context.Response.Redirect(validated.PortalOrigin + "/error")
        Task.CompletedTask) |> ignore
    builder.Services.AddAuthorization() |> ignore

    builder.Services.AddOptions<OpenIdConnectOptions>(oidcScheme).Configure<IDataProtectionProvider>(fun options provider ->
      let inner = PropertiesDataFormat(provider.CreateProtector("Aliss.Oidc.ReferenceState", oidcScheme, "v1"))
      let format = ReferenceStateFormat(inner, 64, TimeSpan.FromMinutes 5.0)
      stateFormat <- Some format
      options.StateDataFormat <- format) |> ignore

    let app = builder.Build()
    // Materialize options before accepting any reservation.
    app.Services.GetRequiredService<Microsoft.Extensions.Options.IOptionsMonitor<OpenIdConnectOptions>>().Get(oidcScheme) |> ignore
    app.Use(Func<HttpContext, RequestDelegate, Task>(fun ctx next ->
      if ctx.Request.Path.StartsWithSegments(PathString "/health") || String.Equals(ctx.Request.Host.Value, "127.0.0.1:8080", StringComparison.Ordinal) then next.Invoke(ctx)
      else ctx.Response.StatusCode <- 400; Task.CompletedTask)) |> ignore
    app.Use(Func<HttpContext, RequestDelegate, Task>(fun ctx next ->
      ctx.Response.Headers.CacheControl <- "no-store, private"
      ctx.Response.Headers.Pragma <- "no-cache"
      ctx.Response.Headers.ContentSecurityPolicy <- "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'"
      ctx.Response.Headers.XContentTypeOptions <- "nosniff"
      ctx.Response.Headers.["Referrer-Policy"] <- "no-referrer"
      ctx.Response.Headers.XFrameOptions <- "DENY"
      ctx.Response.Headers.["Cross-Origin-Opener-Policy"] <- "same-origin"
      ctx.Response.Headers.["Cross-Origin-Resource-Policy"] <- "same-origin"
      ctx.Response.Headers.["Permissions-Policy"] <- "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), midi=(), display-capture=(), clipboard-read=(), clipboard-write=(), local-fonts=(), publickey-credentials-create=(), publickey-credentials-get=(), storage-access=(), screen-wake-lock=(), xr-spatial-tracking=()"
      next.Invoke(ctx))) |> ignore
    app.UseAuthentication() |> ignore
    app.UseAuthorization() |> ignore

    let antiforgery = app.Services.GetRequiredService<IAntiforgery>()
    app.MapHealthChecks "/health/live" |> ignore
    app.MapHealthChecks "/health/ready" |> ignore

    app.MapGet("/auth/session", Func<HttpContext, IResult>(fun ctx ->
      let tokens = antiforgery.GetAndStoreTokens ctx
      match authenticate portalScheme ctx with
      | Ok actor ->
        let role, landing = match actor.Role with | ClinicUser -> "clinic-user", "/create" | Dispatcher -> "dispatcher", "/dispatch" | Radiologist -> "radiologist", "/assigned" | Administrator -> "administrator", "/no-workflow"
        Results.Ok({| authenticated = true; role = role; sessionEpoch = ctx.User.FindFirstValue "session_epoch"; expiresInSeconds = (ticketStore.RemainingForEpoch(ctx.User.FindFirstValue "session_epoch") |> Option.map (fun remaining -> max 0 (int (Math.Floor remaining.TotalSeconds))) |> Option.defaultValue 0); antiforgeryToken = tokens.RequestToken; landingRoute = landing |})
      | Error _ -> Results.Ok({| authenticated = false; role = ""; sessionEpoch = ""; antiforgeryToken = tokens.RequestToken; landingRoute = "/" |}))) |> ignore

    app.MapPost("/auth/login", Func<HttpContext, IResult>(fun ctx ->
      if not (validFormRequest antiforgery ctx) then problem 403 "csrf-rejected" ctx
      else
        let returnUrl = ctx.Request.Form.["returnUrl"].ToString()
        if not (BrowserSecurity.isAllowedReturnUrl returnUrl) then problem 400 "invalid-return-url" ctx
        else
          let properties = AuthenticationProperties(RedirectUri = validated.PortalOrigin + returnUrl)
          if not (stateFormat.Value.TryReserve("login", properties)) then
            ctx.Response.Headers.RetryAfter <- "60"
            problem 503 "auth-capacity" ctx
          else
            try
              ctx.ChallengeAsync(oidcScheme, properties).GetAwaiter().GetResult()
              Results.Empty
            with _ -> problem 503 "authentication-unavailable" ctx)) |> ignore

    app.MapPost("/auth/logout", Func<HttpContext, IResult>(fun ctx ->
      if not (validFormRequest antiforgery ctx) then problem 403 "csrf-rejected" ctx
      else
        ctx.SignOutAsync(portalScheme).GetAwaiter().GetResult()
        let properties = AuthenticationProperties(RedirectUri = validated.PortalOrigin + "/signed-out")
        if not (stateFormat.Value.TryReserve("logout", properties)) then
          ctx.Response.Headers.RetryAfter <- "60"
          problem 503 "auth-capacity" ctx
        else
          try
            ctx.SignOutAsync(oidcScheme, properties).GetAwaiter().GetResult()
            Results.Empty
          with _ -> Results.Redirect(validated.PortalOrigin + "/signed-out"))) |> ignore

    app.MapPost("/api/cases", Func<HttpContext, IResult>(createCase app.Configuration bearerScheme antiforgery false)) |> ignore
    app.MapGet("/api/cases", Func<HttpContext, IResult>(awaitingCases app.Configuration cursorCodec bearerScheme)) |> ignore
    app.MapGet("/api/assignment-targets", Func<HttpContext, IResult>(assignmentTargets app.Configuration cursorCodec bearerScheme)) |> ignore
    app.MapGet("/api/cases/assigned-to-me", Func<HttpContext, IResult>(assignedCases app.Configuration cursorCodec bearerScheme)) |> ignore
    app.MapPut("/api/cases/{caseId:guid}/assignment", Func<HttpContext, Guid, IResult>(fun ctx caseId -> assignCase app.Configuration bearerScheme antiforgery false caseId ctx)) |> ignore
    app.MapGet("/api/cases/{caseId:guid}", Func<HttpContext, Guid, IResult>(fun ctx caseId -> caseDetail app.Configuration bearerScheme caseId ctx)) |> ignore
    app.MapGet("/bff/cases/{caseId:guid}/dicom-web/studies", Func<HttpContext, Guid, Task<IResult>>(fun ctx caseId ->
      match Imaging.tryStudyLookup ctx.Request.Query with
      | None -> Task.FromResult(problem 404 "not-found" ctx)
      | Some study -> Imaging.retrieve app.Configuration (authenticate portalScheme) (fun context -> ticketStore.RemainingForEpoch(context.User.FindFirstValue "session_epoch").IsSome) caseId study Imaging.StudyLookup ctx)) |> ignore
    app.MapGet("/bff/cases/{caseId:guid}/dicom-web/studies/{study}/metadata", Func<HttpContext, Guid, string, Task<IResult>>(fun ctx caseId study -> Imaging.retrieve app.Configuration (authenticate portalScheme) (fun context -> ticketStore.RemainingForEpoch(context.User.FindFirstValue "session_epoch").IsSome) caseId study Imaging.Metadata ctx)) |> ignore
    app.MapGet("/bff/cases/{caseId:guid}/dicom-web/studies/{study}/series/{series}/instances/{instance}/frames/{frame}", Func<HttpContext, Guid, string, string, string, string, Task<IResult>>(fun ctx caseId study series instance frame -> Imaging.retrieve app.Configuration (authenticate portalScheme) (fun context -> ticketStore.RemainingForEpoch(context.User.FindFirstValue "session_epoch").IsSome) caseId study (Imaging.Frame(series,instance,frame)) ctx)) |> ignore
    app.MapGet("/bff/cases/{caseId:guid}/images", Func<HttpContext, Guid, Task<IResult>>(fun ctx caseId -> caseImages app.Configuration (fun context -> ticketStore.RemainingForEpoch(context.User.FindFirstValue "session_epoch").IsSome) caseId ctx)) |> ignore
    let reportSessionActive (context:HttpContext) = ticketStore.RemainingForEpoch(context.User.FindFirstValue "session_epoch").IsSome
    app.MapGet("/bff/cases/mine", Func<HttpContext,IResult>(clinicCases app.Configuration cursorCodec portalScheme reportSessionActive)) |> ignore
    app.MapGet("/bff/cases/{caseId:guid}/report", Func<HttpContext,Guid,IResult>(fun ctx caseId -> Reports.get app.Configuration (authenticate portalScheme) reportSessionActive caseId ctx)) |> ignore
    app.MapGet("/bff/cases/{caseId:guid}/report/draft", Func<HttpContext,Guid,IResult>(fun ctx caseId -> Reports.getSelected app.Configuration (authenticate portalScheme) reportSessionActive caseId (Some 0L) ctx)) |> ignore
    app.MapGet("/bff/cases/{caseId:guid}/report/versions", Func<HttpContext,Guid,IResult>(fun ctx caseId -> Reports.history app.Configuration (authenticate portalScheme) reportSessionActive caseId ctx)) |> ignore
    app.MapGet("/bff/cases/{caseId:guid}/report/versions/{version:long}", Func<HttpContext,Guid,int64,IResult>(fun ctx caseId version -> Reports.getSelected app.Configuration (authenticate portalScheme) reportSessionActive caseId (Some (if version=0L then -1L else version)) ctx)) |> ignore
    app.MapPost("/bff/cases/{caseId:guid}/report/amendments", Func<HttpContext,Guid,IResult>(fun ctx caseId -> Reports.beginAmendment app.Configuration (authenticate portalScheme) antiforgery reportSessionActive caseId ctx)) |> ignore
    app.MapPut("/bff/cases/{caseId:guid}/report", Func<HttpContext,Guid,IResult>(fun ctx caseId -> Reports.mutate app.Configuration (authenticate portalScheme) antiforgery reportSessionActive false caseId ctx)) |> ignore
    app.MapPost("/bff/cases/{caseId:guid}/report/finalize", Func<HttpContext,Guid,IResult>(fun ctx caseId -> Reports.mutate app.Configuration (authenticate portalScheme) antiforgery reportSessionActive true caseId ctx)) |> ignore
    app.MapGet("/bff/demo-studies", Func<HttpContext, IResult>(demoStudies app.Configuration)) |> ignore
    app.MapPost("/bff/uploads", Func<HttpContext, IResult>(Uploads.create app.Configuration (authenticate portalScheme) antiforgery)) |> ignore
    app.MapGet("/bff/uploads/{uploadId:guid}", Func<HttpContext, Guid, IResult>(fun ctx uploadId -> Uploads.status app.Configuration (authenticate portalScheme) uploadId ctx)) |> ignore
    app.MapPost("/bff/uploads/{uploadId:guid}/files", Func<HttpContext, Guid, IResult>(fun ctx uploadId -> Uploads.files app.Configuration (authenticate portalScheme) antiforgery (fun context -> ticketStore.RemainingForEpoch(context.User.FindFirstValue "session_epoch").IsSome) uploadId ctx)) |> ignore
    app.MapPost("/bff/cases", Func<HttpContext, IResult>(createCase app.Configuration portalScheme antiforgery true)) |> ignore
    app.MapGet("/bff/cases", Func<HttpContext, IResult>(awaitingCases app.Configuration cursorCodec portalScheme)) |> ignore
    app.MapGet("/bff/assignment-targets", Func<HttpContext, IResult>(assignmentTargets app.Configuration cursorCodec portalScheme)) |> ignore
    app.MapGet("/bff/cases/assigned-to-me", Func<HttpContext, IResult>(assignedCases app.Configuration cursorCodec portalScheme)) |> ignore
    app.MapPut("/bff/cases/{caseId:guid}/assignment", Func<HttpContext, Guid, IResult>(fun ctx caseId -> assignCase app.Configuration portalScheme antiforgery true caseId ctx)) |> ignore
    app.MapGet("/bff/cases/{caseId:guid}", Func<HttpContext, Guid, IResult>(fun ctx caseId -> caseDetail app.Configuration portalScheme caseId ctx)) |> ignore

    app.Run()
    0
