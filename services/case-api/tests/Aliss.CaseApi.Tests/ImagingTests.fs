namespace Aliss.CaseApi.Tests

open System.Text.Json.Nodes
open Aliss.CaseApi
open Xunit

module ImagingTests =
  [<Theory>]
  [<InlineData("1.2.3", "1.2.4", "1.2.5", "1", true)>]
  [<InlineData("1.2.3", "1.2.4", "1.2.5", "2", false)>]
  [<InlineData("1.2.3", "1.2.4", "1.2.5", "01", false)>]
  [<InlineData("1.2.3", "1.2/4", "1.2.5", "1", false)>]
  [<InlineData("1.2.3", "1.2.4", "../5", "1", false)>]
  [<InlineData("1.02.3", "1.2.4", "1.2.5", "1", false)>]
  let ``frames use exact bounded identifiers`` study series instance frame expected =
    Assert.Equal(expected, Imaging.validOperation study (Imaging.Frame(series,instance,frame)))

  [<Fact>]
  let ``metadata strips nested references and URI VR fields but preserves values`` () =
    let data = JsonNode.Parse("""[{"00081190":{"vr":"UR","Value":["http://private"]},"0040A730":{"vr":"SQ","Value":[{"7FE00010":{"vr":"OW","BulkDataURI":"http://private"},"RetrieveURL":"http://private","0020000D":{"vr":"UI","Value":["1.2.3"]}}]}}]""")
    Imaging.sanitizeMetadata data
    let output = data.ToJsonString()
    Assert.DoesNotContain("http://", output)
    Assert.DoesNotContain("BulkDataURI", output)
    Assert.DoesNotContain("RetrieveURL", output)
    Assert.Contains("1.2.3", output)

  [<Fact>]
  let ``metadata must exactly match catalog hierarchy`` () =
    let data = JsonNode.Parse("""[{"0020000D":{"vr":"UI","Value":["1.2.3"]},"0020000E":{"vr":"UI","Value":["1.2.4"]},"00080018":{"vr":"UI","Value":["1.2.5"]}}]""")
    Assert.True(Imaging.metadataMatches "1.2.3" (Set.ofList ["1.2.4","1.2.5"]) data)
    Assert.False(Imaging.metadataMatches "1.2.6" (Set.ofList ["1.2.4","1.2.5"]) data)
    Assert.False(Imaging.metadataMatches "1.2.3" (Set.ofList ["1.2.4","1.2.6"]) data)
    Assert.False(Imaging.metadataMatches "1.2.3" Set.empty data)

  [<Fact>]
  let ``epoch recheck observes removal without cached authentication`` () = task {
    let store = BoundedTicketStore(2, System.TimeSpan.FromMinutes 15.)
    let identity = System.Security.Claims.ClaimsIdentity([System.Security.Claims.Claim("session_epoch", "test-epoch")], "PortalCookie")
    let ticket = Microsoft.AspNetCore.Authentication.AuthenticationTicket(System.Security.Claims.ClaimsPrincipal(identity), "PortalCookie")
    let tickets = store :> Microsoft.AspNetCore.Authentication.Cookies.ITicketStore
    let! handle = tickets.StoreAsync ticket
    Assert.True(store.RemainingForEpoch("test-epoch").IsSome)
    Assert.True(store.RemainingForEpoch("unknown").IsNone)
    do! tickets.RemoveAsync handle
    Assert.True(store.RemainingForEpoch("test-epoch").IsNone)
  }

  [<Theory>]
  [<InlineData("", false)>]
  [<InlineData("?StudyInstanceUID=1.2.3", false)>]
  [<InlineData("?limit=101&offset=0&fuzzymatching=false&includefield=00081030,00080060&StudyInstanceUID=1.2.3", true)>]
  [<InlineData("?limit=101&offset=0&fuzzymatching=false&includefield=00081030,00080060&StudyInstanceUID=1.2.3&StudyInstanceUID=1.2.4", false)>]
  [<InlineData("?limit=101&offset=0&fuzzymatching=true&includefield=00081030,00080060&StudyInstanceUID=1.2.3", false)>]
  [<InlineData("?limit=101&offset=0&fuzzymatching=false&includefield=00081030,00080060&StudyInstanceUID=1.2.3&PatientName=test", false)>]
  let ``study lookup only accepts exact observed query`` query expected =
    let context = Microsoft.AspNetCore.Http.DefaultHttpContext()
    context.Request.QueryString <- Microsoft.AspNetCore.Http.QueryString(query)
    Assert.Equal(expected, (Imaging.tryStudyLookup context.Request.Query).IsSome)

  [<Fact>]
  let ``study lookup summarizes one verified study without patient discovery identifiers`` () =
    let data = JsonNode.Parse("""[{"0020000D":{"vr":"UI","Value":["1.2.3"]},"0020000E":{"vr":"UI","Value":["1.2.4"]},"00080018":{"vr":"UI","Value":["1.2.5"]},"00080060":{"vr":"CS","Value":["CR"]},"00100020":{"vr":"LO","Value":["synthetic-only"]}}]""")
    let result = Imaging.studySummary data
    Assert.Equal(1, result.AsArray().Count)
    Assert.DoesNotContain("00080018", result.ToJsonString())
    Assert.DoesNotContain("00100020", result.ToJsonString())
    Assert.Contains("00201208", result.ToJsonString())
    Assert.Contains("1.2.3", result.ToJsonString())

  [<Theory>]
  [<InlineData(true, null, "18000000-0000-0000-0000-000000000001", true)>]
  [<InlineData(false, null, "18000000-0000-0000-0000-000000000001", false)>]
  [<InlineData(true, "1.2.3", "18000000-0000-0000-0000-000000000001", false)>]
  [<InlineData(true, null, "00000000-0000-0000-0000-000000000000", false)>]
  [<InlineData(true, null, "invalid", false)>]
  [<InlineData(true, "1.2.3", null, true)>]
  [<InlineData(false, "1.2.3", null, true)>]
  let ``case study source has exactly one authorized interpretation`` bff uid catalog expected =
    Assert.Equal(expected, Domain.caseStudySource bff uid catalog |> Result.isOk)

  [<Fact>]
  let ``archive transport never follows redirects or shares cookies`` () =
    use handler = Imaging.createArchiveHandler()
    Assert.False(handler.AllowAutoRedirect)
    Assert.False(handler.UseCookies)
    Assert.Equal(8, handler.MaxConnectionsPerServer)
    Assert.Null(handler.Credentials)

  [<Theory>]
  [<InlineData(200, "application/dicom+json", true, true)>]
  [<InlineData(302, "application/dicom+json", true, false)>]
  [<InlineData(404, "application/dicom+json", true, false)>]
  [<InlineData(200, "text/html", true, false)>]
  [<InlineData(200, "application/dicom", false, false)>]
  [<InlineData(200, "multipart/related", false, false)>]
  [<InlineData(200, "multipart/related; boundary=test", false, true)>]
  let ``archive only accepts successful bounded response types`` status contentType metadata expected =
    use response = new System.Net.Http.HttpResponseMessage(enum<System.Net.HttpStatusCode> status)
    response.Content <- new System.Net.Http.StringContent("ignored")
    response.Content.Headers.ContentType <- System.Net.Http.Headers.MediaTypeHeaderValue.Parse contentType
    Assert.Equal(expected, Imaging.archiveResponseValid metadata response)

  [<Fact>]
  let ``actual body limit rejects misleading content length`` () = task {
    use content = new System.Net.Http.ByteArrayContent(Array.zeroCreate<byte> 20)
    content.Headers.ContentLength <- 1L
    let! _ = Assert.ThrowsAsync<System.IO.InvalidDataException>(fun () -> Imaging.readBounded 10 content System.Threading.CancellationToken.None :> System.Threading.Tasks.Task)
    return ()
  }

  [<Fact>]
  let ``bounded reader accepts exact limit`` () = task {
    use content = new System.Net.Http.ByteArrayContent(Array.zeroCreate<byte> 10)
    let! bytes = Imaging.readBounded 10 content System.Threading.CancellationToken.None
    Assert.Equal(10, bytes.Length)
  }

  [<Fact>]
  let ``bounded reader honors cancellation`` () = task {
    use content = new System.Net.Http.ByteArrayContent(Array.zeroCreate<byte> 10)
    use cancellation = new System.Threading.CancellationTokenSource()
    cancellation.Cancel()
    let! _ = Assert.ThrowsAnyAsync<System.OperationCanceledException>(fun () -> Imaging.readBounded 10 content cancellation.Token :> System.Threading.Tasks.Task)
    return ()
  }

  [<Fact>]
  let ``image capacity remains reserved until result execution and cancellation releases it`` () = task {
    let config = Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()
    let services = Microsoft.Extensions.DependencyInjection.ServiceCollection()
    Microsoft.Extensions.DependencyInjection.LoggingServiceCollectionExtensions.AddLogging services |> ignore
    use provider = Microsoft.Extensions.DependencyInjection.ServiceCollectionContainerBuilderExtensions.BuildServiceProvider services
    use cancellation = new System.Threading.CancellationTokenSource()
    cancellation.Cancel()
    let contexts = Array.init 9 (fun _ ->
      let ctx = Microsoft.AspNetCore.Http.DefaultHttpContext()
      ctx.Request.Method <- "GET"
      ctx.RequestServices <- provider
      ctx.Response.Body <- new System.IO.MemoryStream()
      ctx.RequestAborted <- cancellation.Token
      ctx)
    let actor = { Subject = "synthetic-actor"; Clinic = "synthetic-clinic"; Role = Radiologist }
    let results = ResizeArray<Microsoft.AspNetCore.Http.IResult>()
    try
      for index in 0..7 do
        let! result = Imaging.retrieve config (fun _ -> Ok actor) (fun _ -> true) (System.Guid.NewGuid()) "1.2.3" Imaging.Metadata contexts[index]
        results.Add result
      let! overflow = Imaging.retrieve config (fun _ -> Ok actor) (fun _ -> true) (System.Guid.NewGuid()) "1.2.3" Imaging.Metadata contexts[8]
      Assert.Equal(503, (overflow :?> Microsoft.AspNetCore.Http.IStatusCodeHttpResult).StatusCode.Value)
    finally
      for index in 0..results.Count - 1 do
        results[index].ExecuteAsync(contexts[index]).GetAwaiter().GetResult()
    let! recovered = Imaging.retrieve config (fun _ -> Ok actor) (fun _ -> true) (System.Guid.NewGuid()) "1.2.3" Imaging.Metadata contexts[8]
    Assert.False(recovered :? Microsoft.AspNetCore.Http.IStatusCodeHttpResult)
    do! recovered.ExecuteAsync contexts[8]
  }
