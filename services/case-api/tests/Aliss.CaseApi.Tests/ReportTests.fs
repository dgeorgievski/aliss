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

  [<Theory>]
  [<InlineData("", "", "27e4fbf9e93f1134c64f994da62845e24573c71bffa58b1eb5b172d84da58970")>]
  [<InlineData("a", "bc", "f4294eb92a2cd390d949168b3f571bea128e9b5176aed98c20a22bad06da56b3")>]
  [<InlineData("ab", "c", "260889b228c64fd3eae6950c6c1a97aad271ab0a0cba3bba1a8e1aabb1b63a65")>]
  [<InlineData(" α\r\n😀 ", "é|:\n", "0e612571df9379d223b7376f2ff025d33a34b282f797f71a8907ec2a71832d2d")>]
  let ``canonical hash agrees with fixed independent UTF8 vectors`` findings impression expected =
    Assert.Equal(expected, Reports.contentHash findings impression)
  [<Fact>]
  let ``canonical hash rejects malformed UTF16 without replacement`` () =
    Assert.Throws<System.Text.EncoderFallbackException>(Action(fun () -> Reports.contentHash (String([|char 0xd800|])) "" |> ignore)) |> ignore
  [<Fact>]
  let ``fields reject escaped unpaired surrogate`` () =
    use document = JsonDocument.Parse("{\"findings\":\"\\uD800\",\"impression\":\"ok\"}")
    rejected 400 "invalid-request" (fun () -> Reports.fields document.RootElement |> ignore)
