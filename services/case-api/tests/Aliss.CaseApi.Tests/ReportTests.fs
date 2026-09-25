namespace Aliss.CaseApi.Tests

open System
open System.Text.Json
open Aliss.CaseApi
open Microsoft.AspNetCore.Http
open Xunit

module ReportTests =
  let rejected (status:int) (code:string) action =
    let error = Assert.Throws<ReportRejected>(Action action)
    match error :> exn with
    | ReportRejected(actualStatus,actualCode) -> Assert.Equal(status,actualStatus); Assert.Equal(code,actualCode)
    | _ -> failwith "Unexpected exception"
  [<Theory>]
  [<InlineData("")>]
  [<InlineData("0")>]
  [<InlineData("W/\"1\"")>]
  [<InlineData("\"-1\"")>]
  [<InlineData("\"1\",\"2\"")>]
  [<InlineData("\" 1\"")>]
  let ``revision requires one strong nonnegative quoted integer`` (tag:string) =
    let ctx = DefaultHttpContext()
    ctx.Request.Headers.IfMatch <- Microsoft.Extensions.Primitives.StringValues(tag)
    rejected (if tag="" then 428 else 400) (if tag="" then "precondition-required" else "invalid-etag") (fun () -> Reports.precondition ctx |> ignore)
  [<Theory>]
  [<InlineData("\"0\"",0L)>]
  [<InlineData("\"42\"",42L)>]
  let ``first save and persisted revision accepted`` (tag:string) (expected:int64) =
    let ctx=DefaultHttpContext()
    ctx.Request.Headers.IfMatch <- Microsoft.Extensions.Primitives.StringValues(tag)
    Assert.Equal(expected,Reports.precondition ctx)
  [<Theory>]
  [<InlineData("null")>]
  [<InlineData("[]")>]
  [<InlineData("{}")>]
  [<InlineData("{\"findings\":null,\"impression\":\"\"}")>]
  [<InlineData("{\"findings\":12,\"impression\":\"\"}")>]
  let ``invalid report shapes fail without echoes`` json =
    use document = JsonDocument.Parse(json:string)
    rejected 400 "invalid-request" (fun () -> Reports.fields document.RootElement |> ignore)
  [<Fact>]
  let ``draft blank allowed and limit counts UTF16 units`` () =
    use blank = JsonDocument.Parse("{\"findings\":\"\",\"impression\":\" \"}")
    Assert.Equal((""," "),Reports.fields blank.RootElement)
    let within = String.replicate 5000 "😀"
    use allowed = JsonDocument.Parse(JsonSerializer.Serialize {| findings=within;impression="" |})
    Assert.Equal((within,""),Reports.fields allowed.RootElement)
    use oversized = JsonDocument.Parse(JsonSerializer.Serialize {| findings=within+"a";impression="" |})
    rejected 400 "report-field-too-long" (fun () -> Reports.fields oversized.RootElement |> ignore)
