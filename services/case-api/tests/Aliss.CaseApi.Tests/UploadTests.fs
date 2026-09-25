namespace Aliss.CaseApi.Tests

open System
open System.Collections.Generic
open Aliss.CaseApi
open Xunit

module UploadTests =
  let private first={file="0.dcm";seriesUid="1.2";instanceUid="1.2.1";sha256="first"}
  let private second={file="1.dcm";seriesUid="1.2";instanceUid="1.2.2";sha256="second"}
  let private manifest={studyUid="1";instances=[|first;second|]}
  let private verify (archive:Dictionary<string,string>) instance id =
    if archive[id]<>instance.sha256 then Uploads.reject 409 "upload-conflict"
  let private find (archive:Dictionary<string,string>) instance = if archive.ContainsKey instance.instanceUid then Some instance.instanceUid else None

  [<Fact>]
  let ``partial archive failure remains recoverable without duplicate writes`` () =
    let archive=Dictionary<string,string>()
    let mutable writes=0
    let import instance =
      writes<-writes+1
      if writes=2 then failwith "simulated interrupted import"
      archive.Add(instance.instanceUid,instance.sha256)
      instance.instanceUid
    let contents()=archive.Keys |> Set.ofSeq
    Assert.Throws<Exception>(fun()->Uploads.completeBatch manifest (find archive) (verify archive) import contents) |> ignore
    Assert.Single(archive) |> ignore
    let retry instance=archive.Add(instance.instanceUid,instance.sha256);writes<-writes+1;instance.instanceUid
    Uploads.completeBatch manifest (find archive) (verify archive) retry contents
    Assert.Equal(2,archive.Count)
    Assert.Equal(3,writes)
    Uploads.completeBatch manifest (find archive) (verify archive) retry contents
    Assert.Equal(3,writes)

  [<Fact>]
  let ``conflicting stored bytes fail before any missing instance is imported`` () =
    let archive=Dictionary<string,string>()
    archive.Add(second.instanceUid,"different-bytes")
    let mutable writes=0
    let import _=writes<-writes+1;"unexpected"
    Assert.Throws<UploadRejected>(fun()->Uploads.completeBatch manifest (find archive) (verify archive) import (fun()->archive.Keys |> Set.ofSeq)) |> ignore
    Assert.Equal(0,writes)
    Assert.Equal("different-bytes",archive[second.instanceUid])

  [<Fact>]
  let ``unexplained extra study instance fails before mutation`` () =
    let archive=Dictionary<string,string>()
    archive.Add("foreign","retained")
    let mutable writes=0
    Assert.Throws<UploadRejected>(fun()->Uploads.completeBatch manifest (find archive) (verify archive) (fun _->writes<-writes+1;"unexpected") (fun()->archive.Keys |> Set.ofSeq)) |> ignore
    Assert.Equal(0,writes)
    Assert.Equal("retained",archive["foreign"])

  [<Fact>]
  let ``manifest retry comparison ignores picker order but detects changed content and membership`` () =
    Assert.Equal(Uploads.canonical manifest,Uploads.canonical {manifest with instances=[|{second with file="0.dcm"};{first with file="1.dcm"}|]})
    Assert.NotEqual<string>(Uploads.canonical manifest,Uploads.canonical {manifest with instances=[|first|]})
    Assert.NotEqual<string>(Uploads.canonical manifest,Uploads.canonical {manifest with instances=[|first;{second with sha256="changed"}|]})

  [<Fact>]
  let ``anonymous status denied and mutations require CSRF before authentication`` () =
    let ctx=Microsoft.AspNetCore.Http.DefaultHttpContext()
    let auth _=Error "unauthenticated"
    let status=Uploads.status null auth (Guid.NewGuid()) ctx
    Assert.Equal(401,(status :?> Microsoft.AspNetCore.Http.IStatusCodeHttpResult).StatusCode.Value)
    for result in [Uploads.create null auth null ctx;Uploads.files null auth null (fun _->true) (Guid.NewGuid()) ctx] do
      Assert.Equal(403,(result :?> Microsoft.AspNetCore.Http.IStatusCodeHttpResult).StatusCode.Value)

  [<Fact>]
  let ``non clinic roles cannot inspect uploads`` () =
    for role in [Dispatcher;Radiologist;Administrator] do
      let ctx=Microsoft.AspNetCore.Http.DefaultHttpContext()
      let auth _=Ok {Subject="synthetic";Clinic="clinic-a";Role=role}
      let result=Uploads.status null auth (Guid.NewGuid()) ctx
      Assert.Equal(403,(result :?> Microsoft.AspNetCore.Http.IStatusCodeHttpResult).StatusCode.Value)

  [<Fact>]
  let ``missing CSRF header rejects multipart without reading request body`` () =
    let ctx=Microsoft.AspNetCore.Http.DefaultHttpContext()
    ctx.Request.ContentType<-"multipart/form-data; boundary=synthetic"
    let auth _=Ok {Subject="synthetic";Clinic="clinic-a";Role=ClinicUser}
    let result=Uploads.files null auth null (fun _->true) (Guid.NewGuid()) ctx
    Assert.Equal(403,(result :?> Microsoft.AspNetCore.Http.IStatusCodeHttpResult).StatusCode.Value)

  [<Fact>]
  let ``bound upload cannot redirect to another owned study`` () =
    let saved=Some(Uploads.canonical manifest)
    let other={manifest with studyUid="2"}
    Assert.Throws<UploadRejected>(fun()->Uploads.requireBoundManifest saved other) |> ignore
    Uploads.requireBoundManifest saved {manifest with instances=Array.rev manifest.instances}
    Uploads.requireBoundManifest None other
