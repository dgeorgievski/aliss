namespace Aliss.CaseApi

open System
open System.IO
open System.Net.Http
open System.Net.Http.Headers
open System.Text
open System.Text.Json.Nodes
open System.Threading
open System.Threading.Tasks
open Microsoft.AspNetCore.Http
open Microsoft.Extensions.Configuration
open Npgsql

/// Exact operations observed in the seeded-study experiment; never an archive proxy.
module Imaging =
  type Operation = Metadata | StudyLookup | Frame of series: string * instance: string * frame: string

  let validOperation study operation =
    Domain.validateStudyUid study &&
    match operation with
    | Metadata | StudyLookup -> true
    | Frame(series, instance, frame) -> Domain.validateStudyUid series && Domain.validateStudyUid instance && frame = "1"

  let tryStudyLookup (query: IQueryCollection) =
    let expected = [ "limit", "101"; "offset", "0"; "fuzzymatching", "false"; "includefield", "00081030,00080060" ]
    let keys = Set.ofList ("StudyInstanceUID" :: (expected |> List.map fst))
    let single key = query.ContainsKey key && query[key].Count = 1
    if query.Count = keys.Count && (query.Keys |> Seq.forall keys.Contains)
       && (expected |> List.forall (fun (key,value) -> single key && query[key][0] = value))
       && single "StudyInstanceUID" && Domain.validateStudyUid (query["StudyInstanceUID"][0])
    then Some(query["StudyInstanceUID"][0])
    else None

  let studySummary (data: JsonNode) =
    let instances = data.AsArray()
    let first = instances[0]
    let study = JsonObject()
    for tag in [ "00080020"; "00080030"; "00080050"; "00081030"; "00100010"; "00100030"; "00100040"; "0020000D"; "00200010" ] do
      if not (isNull first[tag]) then study[tag] <- first[tag].DeepClone()
    let series = instances |> Seq.map (fun item -> item["0020000E"].ToJsonString()) |> Seq.distinct |> Seq.length
    study["00201206"] <- JsonNode.Parse($"{{\"vr\":\"IS\",\"Value\":[{series}]}}")
    study["00201208"] <- JsonNode.Parse($"{{\"vr\":\"IS\",\"Value\":[{instances.Count}]}}")
    if not (isNull first["00080060"]) then study["00080061"] <- first["00080060"].DeepClone()
    let result = JsonArray()
    result.Add(study)
    result :> JsonNode

  /// Remove URI VRs and bulk-data references even in nested DICOM sequences.
  let rec sanitizeMetadata (node: JsonNode) =
    match node with
    | :? JsonObject as obj ->
      let keys = obj |> Seq.map (fun kv -> kv.Key) |> Seq.toArray
      for key in keys do
        let value = obj[key]
        let uriVr = match value with | :? JsonObject as tag -> not (isNull tag["vr"]) && tag["vr"].ToString() = "UR" | _ -> false
        if key = "BulkDataURI" || key = "RetrieveURL" || uriVr then obj.Remove key |> ignore
        elif not (isNull value) then sanitizeMetadata value
    | :? JsonArray as arr -> for value in arr do if not (isNull value) then sanitizeMetadata value
    | _ -> ()

  let metadataMatches study (members: Set<string * string>) (data: JsonNode) =
    let uid (node: JsonNode) (tag: string) =
      try node.[tag].["Value"].[0].GetValue<string>() with _ -> ""
    match data with
    | :? JsonArray as instances when instances.Count > 0 && instances.Count <= 64 ->
      let actual = instances |> Seq.map (fun item -> uid item "0020000E", uid item "00080018") |> Set.ofSeq
      actual.Count = instances.Count && actual = members &&
      instances |> Seq.forall (fun item -> uid item "0020000D" = study)
    | _ -> false

  let private metrics = new System.Diagnostics.Metrics.Meter("Aliss.Imaging")
  let private rejected = metrics.CreateCounter<int64>("anonymous_or_malformed_denials")

  let private auditFailures = metrics.CreateCounter<int64>("audit_unavailable")

  let auditDecision (connection: NpgsqlConnection) (actor: Identity) (caseId: Guid) operation allowed (ct: CancellationToken) =
    task {
      try
        use audit = new NpgsqlCommand("insert into image_access_decisions(event_id,actor_subject_id,clinic_id,case_id,operation,allowed,reason) values(@event,@actor,@clinic,@case,@operation,@allowed,@reason)", connection)
        audit.CommandTimeout <- 2
        audit.Parameters.AddWithValue("event", Guid.NewGuid()) |> ignore
        audit.Parameters.AddWithValue("actor", actor.Subject) |> ignore
        audit.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
        audit.Parameters.Add("case", NpgsqlTypes.NpgsqlDbType.Uuid).Value <- if allowed then box caseId else box DBNull.Value
        audit.Parameters.AddWithValue("operation", match operation with Frame _ -> "frame" | _ -> "metadata") |> ignore
        audit.Parameters.AddWithValue("allowed", allowed) |> ignore
        audit.Parameters.AddWithValue("reason", if allowed then "authorized" else "denied") |> ignore
        let! _ = audit.ExecuteNonQueryAsync ct
        return true
      with _ ->
        auditFailures.Add 1L
        // Fixed operational signal: never format exception, request, identifiers or credentials.
        Console.Error.WriteLine("image-audit-unavailable")
        return false
    }

  let archiveResponseValid isMetadata (response: HttpResponseMessage) =
    let contentType = response.Content.Headers.ContentType
    let expected = if isMetadata then "application/dicom+json" else "multipart/related"
    response.IsSuccessStatusCode && not (isNull contentType) && contentType.MediaType = expected
    && (isMetadata || (contentType.Parameters |> Seq.exists (fun item -> item.Name = "boundary" && not (String.IsNullOrWhiteSpace item.Value))))

  /// Consume actual bytes with cancellation, even when Content-Length is absent or incorrect.
  let readBounded maximum (content: HttpContent) (ct: CancellationToken) =
    task {
      use! source = content.ReadAsStreamAsync ct
      use buffer = new MemoryStream()
      let chunk = Array.zeroCreate<byte> 65536
      let mutable more = true
      while more do
        let! count = source.ReadAsync(chunk.AsMemory(), ct)
        if count = 0 then more <- false
        elif buffer.Length + int64 count > int64 maximum then raise (InvalidDataException "image-response-limit")
        else do! buffer.WriteAsync(chunk.AsMemory(0,count), ct)
      return buffer.ToArray()
    }

  let createArchiveHandler () = new HttpClientHandler(AllowAutoRedirect = false, UseCookies = false, MaxConnectionsPerServer = 8)

  let private gate = new SemaphoreSlim(8, 8)
  let private handler = createArchiveHandler ()
  let private client = new HttpClient(handler, Timeout = TimeSpan.FromSeconds 10.)
  let private failure (status: int) = Results.Problem(statusCode = Nullable status, title = "Image request could not be completed")

  let retrieve (config: IConfiguration) (authenticate: HttpContext -> Result<Identity,string>) (sessionActive: HttpContext -> bool) (caseId: Guid) study operation (ctx: HttpContext) =
    task {
      ctx.Response.Headers.CacheControl <- "no-store, private"
      let isMetadata = match operation with Frame _ -> false | _ -> true
      let queryValid = if operation = StudyLookup then tryStudyLookup ctx.Request.Query = Some study else ctx.Request.Query.Count = 0
      if ctx.Request.Method <> "GET" || not queryValid || not (validOperation study operation) then
        rejected.Add 1L
        return failure 404
      else
        match authenticate ctx with
        | Error _ ->
          rejected.Add 1L
          return failure 401
        | Ok actor ->
          if not (gate.Wait 0) then return failure 503
          else
            let work () = task {
              try
                use cancellation = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted)
                cancellation.CancelAfter(TimeSpan.FromSeconds 12.)
                let ct = cancellation.Token
                use connection = new NpgsqlConnection(config.GetConnectionString "cases")
                do! connection.OpenAsync ct
                let hierarchy =
                  match operation with
                  | Metadata | StudyLookup -> ""
                  | Frame _ -> " and exists(select 1 from demo_instances i where i.catalog_id=d.catalog_id and i.series_uid=@series and i.instance_uid=@instance and i.frame_count=1)"
                use check = new NpgsqlCommand("select 1 from cases c join demo_studies d on d.catalog_id=c.demo_study_id and d.clinic_id=c.clinic_id and d.study_uid=c.study_uid where c.case_id=@case and c.clinic_id=@clinic and c.state='assigned' and c.assigned_radiologist_subject_id=@actor and d.ready and d.study_uid=@study" + hierarchy, connection)
                check.CommandTimeout <- 3
                check.Parameters.AddWithValue("case", caseId) |> ignore
                check.Parameters.AddWithValue("clinic", actor.Clinic) |> ignore
                check.Parameters.AddWithValue("actor", actor.Subject) |> ignore
                check.Parameters.AddWithValue("study", study) |> ignore
                match operation with
                | Frame(series, instance, _) ->
                  check.Parameters.AddWithValue("series", series) |> ignore
                  check.Parameters.AddWithValue("instance", instance) |> ignore
                | _ -> ()
                let! matched = check.ExecuteScalarAsync ct
                let allowed = actor.Role = Radiologist && not (isNull matched)
                let! audited = auditDecision connection actor caseId operation allowed ct
                if not allowed then return failure 404
                elif not audited then return failure 503
                else
                  let origin = config["Imaging:Origin"]
                  if origin <> "http://orthanc:8042" then return failure 503
                  else
                    let suffix = match operation with | Metadata | StudyLookup -> "/metadata" | Frame(series, instance, frame) -> $"/series/{series}/instances/{instance}/frames/{frame}"
                    use request = new HttpRequestMessage(HttpMethod.Get, origin + "/dicom-web/studies/" + study + suffix)
                    let credentials = Convert.ToBase64String(Encoding.UTF8.GetBytes(config["Imaging:Username"] + ":" + config["Imaging:Password"]))
                    request.Headers.Authorization <- AuthenticationHeaderValue("Basic", credentials)
                    request.Headers.TryAddWithoutValidation("Accept", if isMetadata then "application/dicom+json" else "multipart/related; type=\"application/octet-stream\"; transfer-syntax=1.2.840.10008.1.2.1") |> ignore
                    use! response = client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct)
                    let contentType = response.Content.Headers.ContentType
                    if not (archiveResponseValid isMetadata response) then return failure 502
                    else
                      let maximum = if isMetadata then 2 * 1024 * 1024 else 16 * 1024 * 1024
                      let! bytes = readBounded maximum response.Content ct
                      if not (sessionActive ctx) then return failure 401
                      elif isMetadata then
                        let data = JsonNode.Parse(bytes)
                        use hierarchyCheck = new NpgsqlCommand("select i.series_uid,i.instance_uid from demo_instances i join cases c on c.demo_study_id=i.catalog_id where c.case_id=@case limit 65", connection)
                        hierarchyCheck.CommandTimeout <- 3
                        hierarchyCheck.Parameters.AddWithValue("case", caseId) |> ignore
                        use! reader = hierarchyCheck.ExecuteReaderAsync ct
                        let mutable members = Set.empty
                        let mutable reading = true
                        while reading do
                          let! exists = reader.ReadAsync ct
                          if exists then members <- members.Add(reader.GetString 0, reader.GetString 1)
                          else reading <- false
                        if not (metadataMatches study members data) then return failure 502
                        elif not (sessionActive ctx) then return failure 401
                        else
                          sanitizeMetadata data
                          let result = if operation = StudyLookup then studySummary data else data
                          return Results.Text(result.ToJsonString(), "application/dicom+json")
                      else return Results.Bytes(bytes, contentType.ToString())
              with _ -> return failure 503
            }
            // Hold capacity through response transmission, including client cancellation.
            return { new IResult with
              member _.ExecuteAsync(responseContext) =
                task {
                  try
                    let! result = work()
                    do! result.ExecuteAsync responseContext
                  finally gate.Release() |> ignore
                } :> Task }
    }
