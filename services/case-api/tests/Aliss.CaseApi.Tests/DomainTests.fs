namespace Aliss.CaseApi.Tests
open System
open Xunit
open Aliss.CaseApi

type DomainTests() =
  [<Theory>]
  [<InlineData("1.2.826.0.1.3680043.10.543.1")>]
  [<InlineData("1")>]
  member _.``synthetic DICOM UID syntax is accepted``(uid) = Assert.True(Domain.validateStudyUid uid)
  [<Theory>]
  [<InlineData("")>]
  [<InlineData("not-a-uid")>]
  [<InlineData("1..2")>]
  member _.``non UID syntax is rejected``(uid) = Assert.False(Domain.validateStudyUid uid)
  [<Fact>]
  member _.``only awaiting case can transition to assigned``() =
    let c={Id=Guid.NewGuid();Clinic="clinic-a";StudyUid="1.2.3";State=AwaitingAssignment;Creator="u";Version=1L}
    let assigned = match Domain.assign "r" c with | Ok value -> value | Error _ -> failwith "unexpected transition rejection"
    Assert.Equal(2L,assigned.Version)
    Assert.True(Domain.assign "r2" assigned |> Result.isError)
