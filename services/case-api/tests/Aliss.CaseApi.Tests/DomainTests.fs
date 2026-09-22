namespace Aliss.CaseApi.Tests
open System
open Xunit
open Aliss.CaseApi

type DomainTests() =
  [<Theory>]
  [<InlineData("1.2.826.0.1.3680043.10.543.1")>]
  [<InlineData("1")>]
  [<InlineData("0")>]
  [<InlineData("1.0.2")>]
  member _.``synthetic DICOM UID syntax is accepted``(uid) = Assert.True(Domain.validateStudyUid uid)

  [<Theory>]
  [<InlineData("00")>]
  [<InlineData("01.2")>]
  [<InlineData("1.02")>]
  [<InlineData("1.00.2")>]
  member _.``multi digit components with leading zeroes are rejected``(uid) = Assert.False(Domain.validateStudyUid uid)

  [<Theory>]
  [<InlineData("")>]
  [<InlineData(".1")>]
  [<InlineData("1.")>]
  [<InlineData("1..2")>]
  member _.``empty UID components are rejected``(uid) = Assert.False(Domain.validateStudyUid uid)

  [<Theory>]
  [<InlineData("not-a-uid")>]
  [<InlineData("1.a.2")>]
  [<InlineData("1 2")>]
  [<InlineData(" 1.2")>]
  [<InlineData("1.2 ")>]
  [<InlineData("1.٢")>]
  member _.``non ASCII digits and whitespace are rejected``(uid) = Assert.False(Domain.validateStudyUid uid)

  [<Fact>]
  member _.``UID length boundary is enforced``() =
    Assert.True(Domain.validateStudyUid(String('1', 64)))
    Assert.False(Domain.validateStudyUid(String('1', 65)))

  [<Fact>]
  member _.``only awaiting case can transition to assigned``() =
    let c={Id=Guid.NewGuid();Clinic="clinic-a";StudyUid="1.2.3";State=AwaitingAssignment;Creator="u";Version=1L}
    let assigned = match Domain.assign "r" c with | Ok value -> value | Error _ -> failwith "unexpected transition rejection"
    Assert.Equal(2L,assigned.Version)
    Assert.True(Domain.assign "r2" assigned |> Result.isError)
