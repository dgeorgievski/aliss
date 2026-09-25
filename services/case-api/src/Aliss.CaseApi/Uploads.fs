namespace Aliss.CaseApi

open System
open System.IO
open System.Diagnostics
open System.Net.Http
open System.Net.Http.Headers
open System.Security.Cryptography
open System.Text
open System.Text.Json
open System.Threading
open Microsoft.AspNetCore.Http
open Microsoft.AspNetCore.WebUtilities
open Microsoft.AspNetCore.Antiforgery
open Microsoft.Extensions.Configuration
open Microsoft.Net.Http.Headers
open Npgsql

type UploadInstance = { file: string; seriesUid: string; instanceUid: string; sha256: string }
type UploadManifest = { studyUid: string; instances: UploadInstance array }
exception UploadRejected of int * string

module Uploads =
  let lockKey = 250019L
  let maxFile = 12L * 1024L * 1024L
  let maxBatch = 64L * 1024L * 1024L
  let private gate = new SemaphoreSlim(1, 1)
  let private handler = new HttpClientHandler(AllowAutoRedirect=false, UseProxy=false, UseCookies=false)
  let private client = new HttpClient(handler, Timeout=TimeSpan.FromSeconds 110.)
  let reject status code = raise (UploadRejected(status,code))
  let private jsonOptions = JsonSerializerOptions(PropertyNameCaseInsensitive=true)
  let private command (conn:NpgsqlConnection) sql (values:(string*obj) list) =
    let cmd = new NpgsqlCommand(sql,conn)
    cmd.CommandTimeout <- 5
    for key,value in values do cmd.Parameters.AddWithValue(key,value) |> ignore
    cmd
  let private run conn sql values =
    use cmd = command conn sql values
    cmd.ExecuteNonQuery() |> ignore
  let private scalar conn sql values =
    use cmd = command conn sql values
    cmd.ExecuteScalar()
  let private connect (config:IConfiguration) =
    let conn = new NpgsqlConnection(config.GetConnectionString "cases")
    conn.Open()
    conn
  let private owned conn id (actor:Identity) =
    use cmd = command conn "select status,manifest::text,catalog_id from study_uploads where upload_id=@id and clinic_id=@clinic and creator=@actor" ["id",box id;"clinic",box actor.Clinic;"actor",box actor.Subject]
    use r = cmd.ExecuteReader()
    if not(r.Read()) then reject 404 "not-found"
    r.GetString 0, (if r.IsDBNull 1 then None else Some(r.GetString 1)), (if r.IsDBNull 2 then None else Some(r.GetGuid 2))
  let private response id (status,_,catalog:Guid option) = Results.Json {| uploadId=id; status=status; demoStudyId=catalog |}
  let private failure status code = Results.Problem(statusCode=Nullable status,title="Upload could not be completed",extensions=dict["code",box code])
  let private audit conn id outcome = run conn "insert into upload_events(event_id,upload_id,outcome) values(@event,@id,@outcome)" ["event",box(Guid.NewGuid());"id",box id;"outcome",box outcome]
  let private actorFor authenticate ctx =
    match authenticate ctx with
    | Error _ -> reject 401 "session-expired"
    | Ok actor when actor.Role<>ClinicUser -> reject 403 "forbidden"
    | Ok actor -> actor
  let private csrf (anti:IAntiforgery) (ctx:HttpContext) =
    if String.IsNullOrEmpty(ctx.Request.Headers.["X-CSRF-TOKEN"].ToString()) || not(BrowserSecurity.isExpectedOrigin ctx) then reject 403 "csrf-rejected"
    try anti.ValidateRequestAsync(ctx).GetAwaiter().GetResult() with _ -> reject 403 "csrf-rejected"
  let create config authenticate anti (ctx:HttpContext) =
    ctx.Response.Headers.CacheControl <- "no-store, private"
    try
      csrf anti ctx
      let actor=actorFor authenticate ctx
      if isNull ctx.Request.ContentType || not(ctx.Request.ContentType.StartsWith "application/json") then reject 400 "invalid-request"
      use conn=connect config
      let id=Guid.NewGuid()
      run conn "insert into study_uploads(upload_id,clinic_id,creator,status) values(@id,@clinic,@actor,'receiving')" ["id",box id;"clinic",box actor.Clinic;"actor",box actor.Subject]
      Results.Json({|uploadId=id;status="receiving"|},statusCode=201)
    with UploadRejected(s,c)->failure s c | _ -> failure 503 "upload-unavailable"
  let status config authenticate id (ctx:HttpContext) =
    ctx.Response.Headers.CacheControl <- "no-store, private"
    try
      let actor=actorFor authenticate ctx
      use conn=connect config
      let state,_,catalog=owned conn id actor
      let error=scalar conn "select failure_code from study_uploads where upload_id=@id" ["id",box id]
      Results.Json {| uploadId=id;status=state;demoStudyId=catalog;code=if isNull error || Convert.IsDBNull error then null else string error |}
    with UploadRejected(s,c)->failure s c | _ -> failure 503 "upload-unavailable"

  let private receive (ctx:HttpContext) dir (token:CancellationToken) =
    if ctx.Request.ContentLength.HasValue && ctx.Request.ContentLength.Value>maxBatch+65536L then reject 413 "upload-limits"
    let mutable media=Unchecked.defaultof<Microsoft.Net.Http.Headers.MediaTypeHeaderValue>
    if not(Microsoft.Net.Http.Headers.MediaTypeHeaderValue.TryParse(ctx.Request.ContentType,&media)) || media.MediaType.Value<>"multipart/form-data" then reject 400 "invalid-request"
    let boundary=HeaderUtilities.RemoveQuotes(media.Boundary).Value
    if String.IsNullOrEmpty boundary || boundary.Length>128 then reject 400 "invalid-request"
    let reader=MultipartReader(boundary,ctx.Request.Body)
    reader.HeadersCountLimit<-8
    reader.HeadersLengthLimit<-2048
    reader.BodyLengthLimit<-Nullable(maxFile+1L)
    let mutable total=0L
    let mutable count=0
    let mutable section=reader.ReadNextSectionAsync(token).GetAwaiter().GetResult()
    let buffer=Array.zeroCreate<byte> 65536
    while not(isNull section) do
      if count>=16 then reject 413 "upload-limits"
      let mutable disposition=Unchecked.defaultof<Microsoft.Net.Http.Headers.ContentDispositionHeaderValue>
      if not(Microsoft.Net.Http.Headers.ContentDispositionHeaderValue.TryParse(section.ContentDisposition,&disposition)) || disposition.DispositionType.Value<>"form-data" || (not disposition.FileName.HasValue && not disposition.FileNameStar.HasValue) then reject 400 "invalid-request"
      use file=File.Create(Path.Combine(dir,string count+".dcm"))
      let mutable size=0L
      let mutable read=section.Body.ReadAsync(buffer,0,buffer.Length,token).GetAwaiter().GetResult()
      while read>0 do
        size<-size+int64 read
        total<-total+int64 read
        if size>maxFile || total>maxBatch then reject 413 "upload-limits"
        file.Write(buffer,0,read)
        read<-section.Body.ReadAsync(buffer,0,buffer.Length,token).GetAwaiter().GetResult()
      if size=0L then reject 400 "invalid-dicom"
      count<-count+1
      section<-reader.ReadNextSectionAsync(token).GetAwaiter().GetResult()
    if count=0 then reject 400 "invalid-dicom"

  let private validate dir token =
    let start=ProcessStartInfo("python3")
    start.ArgumentList.Add "/app/validate_upload.py"
    start.ArgumentList.Add dir
    start.RedirectStandardOutput<-true
    start.RedirectStandardError<-true
    start.UseShellExecute<-false
    use proc=new Process(StartInfo=start)
    if not(proc.Start()) then reject 503 "upload-unavailable"
    try
      // Helper has a fixed, bounded JSON contract; cap reads even if it malfunctions.
      let chars=Array.zeroCreate<char> 16385
      let mutable size=0
      let mutable n=proc.StandardOutput.ReadAsync(chars.AsMemory(size,chars.Length-size),token).AsTask().GetAwaiter().GetResult()
      while n>0 do
        size<-size+n
        if size>=chars.Length then reject 400 "invalid-dicom"
        n<-proc.StandardOutput.ReadAsync(chars.AsMemory(size,chars.Length-size),token).AsTask().GetAwaiter().GetResult()
      proc.WaitForExitAsync(token).GetAwaiter().GetResult()
      let output=String(chars,0,size)
      use doc=JsonDocument.Parse output
      let mutable err=Unchecked.defaultof<JsonElement>
      if doc.RootElement.TryGetProperty("error",&err) then
        let code=err.GetString()
        let allowed=set["invalid_dicom";"unsupported_dicom";"mixed_studies";"inconsistent_metadata";"duplicate_instance";"upload_limits"]
        reject 400 (if allowed.Contains code then code.Replace('_','-') else "invalid-dicom")
      if proc.ExitCode<>0 then reject 400 "invalid-dicom"
      JsonSerializer.Deserialize<UploadManifest>(output,jsonOptions)
    finally
      if not proc.HasExited then proc.Kill(true)

  let canonical (manifest:UploadManifest) =
    {| studyUid=manifest.studyUid; instances=manifest.instances |> Array.map(fun i -> {|seriesUid=i.seriesUid;instanceUid=i.instanceUid;sha256=i.sha256|}) |> Array.sortBy(fun i -> i.instanceUid) |} |> JsonSerializer.Serialize

  let requireBoundManifest (saved:string option) (incoming:UploadManifest) =
    match saved with
    | Some content when canonical(JsonSerializer.Deserialize<UploadManifest>(content,jsonOptions))<>canonical incoming -> reject 409 "upload-conflict"
    | _ -> ()

  let private archive (config:IConfiguration) (token:CancellationToken) methodName path (body:byte[] option) maxBytes =
    let origin=config["Imaging:Origin"]
    if origin<>"http://orthanc:8042" then reject 503 "upload-unavailable"
    use request=new HttpRequestMessage(methodName, origin+path)
    request.Headers.Authorization<-AuthenticationHeaderValue("Basic",Convert.ToBase64String(Encoding.UTF8.GetBytes(config["Imaging:Username"]+":"+config["Imaging:Password"])))
    match body with Some bytes -> request.Content<-new ByteArrayContent(bytes) | None -> ()
    use resp=client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,token).GetAwaiter().GetResult()
    if not resp.IsSuccessStatusCode then reject 503 "upload-failed"
    use stream=resp.Content.ReadAsStream(token)
    use output=new MemoryStream()
    let buffer=Array.zeroCreate<byte> 65536
    let mutable n=stream.ReadAsync(buffer,0,buffer.Length,token).GetAwaiter().GetResult()
    while n>0 do
      if output.Length+int64 n>maxBytes then reject 503 "upload-failed"
      output.Write(buffer,0,n)
      n<-stream.ReadAsync(buffer,0,buffer.Length,token).GetAwaiter().GetResult()
    output.ToArray()
  let private lookup config token (uid:string) =
    use doc=JsonDocument.Parse(archive config token HttpMethod.Post "/tools/lookup" (Some(Encoding.UTF8.GetBytes uid)) 65536L)
    doc.RootElement.EnumerateArray() |> Seq.map(fun e -> e.GetProperty("Type").GetString(),e.GetProperty("ID").GetString()) |> Seq.toArray
  let private checkInstance config token (manifest:UploadManifest) (instance:UploadInstance) archiveId =
    use doc=JsonDocument.Parse(archive config token HttpMethod.Get ($"/instances/{archiveId}/simplified-tags") None 262144L)
    let tag (name:string)=doc.RootElement.GetProperty(name).GetString()
    if tag "StudyInstanceUID"<>manifest.studyUid || tag "SeriesInstanceUID"<>instance.seriesUid || tag "SOPInstanceUID"<>instance.instanceUid then reject 409 "upload-conflict"
    let bytes=archive config token HttpMethod.Get ($"/instances/{archiveId}/file") None maxFile
    if Convert.ToHexString(SHA256.HashData bytes).ToLowerInvariant()<>instance.sha256 then reject 409 "upload-conflict"
  // Shared by the production archive path and fault-injection tests. No publication occurs here.
  let completeBatch (manifest:UploadManifest) find verify importMissing studyInstances =
    let present=manifest.instances |> Array.choose(fun instance ->
      match find instance with
      | None -> None
      | Some id -> verify instance id; Some id) |> Set.ofArray
    if studyInstances()<>present then reject 409 "upload-conflict"
    let accepted =
      manifest.instances |> Array.map(fun instance ->
        let id = match find instance with Some id -> id | None -> importMissing instance
        verify instance id
        id) |> Set.ofArray
    if accepted.Count<>manifest.instances.Length || studyInstances()<>accepted then reject 409 "upload-conflict"

  let private reconcile config token manifest dir =
    let find instance =
      let found=lookup config token instance.instanceUid
      if found.Length=0 then None
      elif found.Length=1 && fst found[0]="Instance" then Some(snd found[0])
      else reject 409 "upload-conflict"
    let import instance =
      let bytes=File.ReadAllBytes(Path.Combine(dir,instance.file))
      archive config token HttpMethod.Post "/instances" (Some bytes) 65536L |> ignore
      match find instance with Some id->id | None->reject 409 "upload-conflict"
    let studyInstances () =
      let studies=lookup config token manifest.studyUid
      if studies.Length=0 then Set.empty
      elif studies.Length<>1 || fst studies[0]<>"Study" then reject 409 "upload-conflict"
      else
        use doc=JsonDocument.Parse(archive config token HttpMethod.Get ($"/studies/{snd studies[0]}/instances") None 262144L)
        doc.RootElement.EnumerateArray() |> Seq.map(fun e->e.GetProperty("ID").GetString()) |> Set.ofSeq
    completeBatch manifest find (checkInstance config token manifest) import studyInstances

  let files config authenticate anti sessionActive requestId (ctx:HttpContext) =
    let mutable id=requestId
    ctx.Response.Headers.CacheControl <- "no-store, private"
    try
      csrf anti ctx
      let actor=actorFor authenticate ctx
      if not(gate.Wait 0) then reject 409 "upload-busy"
      try
        use cancellation=CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted)
        cancellation.CancelAfter(TimeSpan.FromSeconds 120.)
        let token=cancellation.Token
        use conn=connect config
        owned conn id actor |> ignore
        let locked=scalar conn "select pg_try_advisory_lock(@key)" ["key",box lockKey] :?> bool
        if not locked then reject 409 "upload-busy"
        try
          let mutable previous=owned conn id actor
          let dir=Path.Combine(Path.GetTempPath(),"aliss-upload-"+Guid.NewGuid().ToString("N"))
          Directory.CreateDirectory(dir, UnixFileMode.UserRead ||| UnixFileMode.UserWrite ||| UnixFileMode.UserExecute) |> ignore
          try
            try
              run conn "update study_uploads set status=case when status='ready' then status else 'receiving' end,updated_at=now(),failure_code=null where upload_id=@id" ["id",box id]
              receive ctx dir token
              run conn "update study_uploads set status=case when status='ready' then status else 'processing' end,updated_at=now() where upload_id=@id" ["id",box id]
              let manifest=validate dir token
              let content=canonical manifest
              // A bound upload ID is immutable even if another owned study would be an exact match.
              let _,boundManifest,_=previous
              requireBoundManifest boundManifest manifest
              let candidate=scalar conn "select upload_id from upload_uid_claims where uid=@uid" ["uid",box manifest.studyUid]
              if not(isNull candidate) && (candidate :?> Guid)<>id then
                let canonicalId=candidate :?> Guid
                let candidateState=owned conn canonicalId actor
                let _,candidateManifest,_=candidateState
                match candidateManifest with
                | Some saved when canonical(JsonSerializer.Deserialize<UploadManifest>(saved,jsonOptions))=content ->
                  use redirectTx=conn.BeginTransaction()
                  run conn "update study_uploads set status='failed',failure_code='retry-existing-upload',updated_at=now() where upload_id=@id and status<>'ready'" ["id",box id]
                  audit conn id "retry-existing-upload"
                  redirectTx.Commit()
                  id<-canonicalId
                  previous<-candidateState
                  run conn "update study_uploads set status=case when status='ready' then status else 'processing' end,updated_at=now() where upload_id=@id" ["id",box id]
                | _ -> reject 409 "upload-conflict"
              let _,existing,catalog=previous
              match existing with
              | Some saved when canonical(JsonSerializer.Deserialize<UploadManifest>(saved,jsonOptions))<>content -> reject 409 "upload-conflict"
              | _ -> ()
              if catalog.IsSome then
                if not(sessionActive ctx) then reject 401 "session-expired"
                response id previous
              else
                let claims=Array.concat [ [|manifest.studyUid|];manifest.instances |> Array.map _.seriesUid |> Array.distinct;manifest.instances |> Array.map _.instanceUid ]
                if claims.Length<>(claims |> Array.distinct |> Array.length) then reject 400 "inconsistent-metadata"
                if existing.IsNone then
                  for uid in claims do
                    if not(isNull(scalar conn "select 1 from upload_uid_claims where uid=@uid" ["uid",box uid])) || (lookup config token uid).Length<>0 then reject 409 "duplicate-study"
                  if not(isNull(scalar conn "select 1 from cases where study_uid=@uid union all select 1 from demo_studies where study_uid=@uid limit 1" ["uid",box manifest.studyUid])) then reject 409 "duplicate-study"
                  // This transaction commits BEFORE the first archive write. Claims survive import failure/crash.
                  use tx=conn.BeginTransaction()
                  for uid in claims do run conn "insert into upload_uid_claims(uid,upload_id) values(@uid,@id)" ["uid",box uid;"id",box id]
                  run conn "update study_uploads set manifest=cast(@manifest as jsonb) where upload_id=@id" ["manifest",box content;"id",box id]
                  audit conn id "reserved"
                  tx.Commit()
                // Verify all already-present reserved objects BEFORE adding any missing instances.
                let mutable presentIds=Set.empty
                for instance in manifest.instances do
                  let found=lookup config token instance.instanceUid
                  if found.Length>0 then
                    if found.Length<>1 || fst found[0]<>"Instance" then reject 409 "upload-conflict"
                    checkInstance config token manifest instance (snd found[0])
                    presentIds<-presentIds.Add(snd found[0])
                let studies=lookup config token manifest.studyUid
                if studies.Length>0 then
                  if studies.Length<>1 || fst studies[0]<>"Study" then reject 409 "upload-conflict"
                  use doc=JsonDocument.Parse(archive config token HttpMethod.Get ($"/studies/{snd studies[0]}/instances") None 262144L)
                  let actual=doc.RootElement.EnumerateArray() |> Seq.map(fun e->e.GetProperty("ID").GetString()) |> Set.ofSeq
                  if actual<>presentIds then reject 409 "upload-conflict"
                for series in manifest.instances |> Array.map _.seriesUid |> Array.distinct do
                  let found=lookup config token series
                  if found.Length>0 then
                    if found.Length<>1 || fst found[0]<>"Series" then reject 409 "upload-conflict"
                    use hierarchy=JsonDocument.Parse(archive config token HttpMethod.Get ($"/series/{snd found[0]}") None 262144L)
                    if studies.Length<>1 || hierarchy.RootElement.GetProperty("ParentStudy").GetString()<>snd studies[0] then reject 409 "upload-conflict"
                    use doc=JsonDocument.Parse(archive config token HttpMethod.Get ($"/series/{snd found[0]}/instances") None 262144L)
                    let actual=doc.RootElement.EnumerateArray() |> Seq.map(fun e->e.GetProperty("ID").GetString()) |> Set.ofSeq
                    if not(Set.isSubset actual presentIds) then reject 409 "upload-conflict"
                reconcile config token manifest dir
                token.ThrowIfCancellationRequested()
                if not(sessionActive ctx) then reject 401 "session-expired"
                let catalogId=Guid.NewGuid()
                use tx=conn.BeginTransaction()
                run conn "insert into demo_studies(catalog_id,clinic_id,study_uid,display_label,ready) values(@catalog,@clinic,@uid,'Uploaded X-ray study',true)" ["catalog",box catalogId;"clinic",box actor.Clinic;"uid",box manifest.studyUid]
                for instance in manifest.instances do
                  run conn "insert into demo_instances(catalog_id,series_uid,instance_uid,frame_count) values(@catalog,@series,@instance,1)" ["catalog",box catalogId;"series",box instance.seriesUid;"instance",box instance.instanceUid]
                run conn "update study_uploads set status='ready',catalog_id=@catalog,failure_code=null,updated_at=now() where upload_id=@id" ["id",box id;"catalog",box catalogId]
                audit conn id "ready"
                tx.Commit()
                response id ("ready",None,Some catalogId)
            with
            | ex ->
              let code=match ex with UploadRejected(_,c)->c | :? InvalidDataException -> "upload-limits" | :? OperationCanceledException -> "upload-interrupted" | _ -> "upload-failed"
              try
                use tx=conn.BeginTransaction()
                run conn "update study_uploads set status='failed',failure_code=@code,updated_at=now() where upload_id=@id and status<>'ready'" ["id",box id;"code",box code]
                audit conn id code
                tx.Commit()
              with _ -> ()
              match ex with UploadRejected _ -> reraise() | :? InvalidDataException -> reject 413 code | _ -> reject 503 code
          finally
            try Directory.Delete(dir,true) with _ -> ()
        finally
          scalar conn "select pg_advisory_unlock(@key)" ["key",box lockKey] |> ignore
      finally gate.Release() |> ignore
    with UploadRejected(s,c)->failure s c | _ -> failure 503 "upload-unavailable"
