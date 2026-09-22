namespace Aliss.CaseApi.Tests

open System
open System.Collections.Concurrent
open System.Security.Claims
open System.Threading.Tasks
open Microsoft.AspNetCore.Authentication
open Microsoft.AspNetCore.Authentication.Cookies
open Xunit
open Aliss.CaseApi

type SecurityTests() =
  let validSettings = {
    PortalOrigin = BrowserSecurity.expectedPortalOrigin
    KeycloakOrigin = BrowserSecurity.expectedKeycloakOrigin
    PublicIssuer = BrowserSecurity.expectedPublicIssuer
    InternalIssuer = BrowserSecurity.expectedInternalIssuer
    ClientId = "aliss-portal-bff"
    ClientSecret = String('s', 32)
    CursorKey = String('c', 32)
  }

  [<Fact>]
  member _.``reviewed development topology is accepted``() =
    Assert.True(BrowserSecurity.validateSettings true validSettings |> Result.isOk)

  [<Theory>]
  [<InlineData("http://localhost:8080")>]
  [<InlineData("http://127.0.0.2:8080")>]
  [<InlineData("https://127.0.0.1:8080")>]
  [<InlineData("http://192.168.1.10:8080")>]
  member _.``alternate portal topology fails closed``(origin) =
    Assert.True(BrowserSecurity.validateSettings true { validSettings with PortalOrigin = origin } |> Result.isError)

  [<Fact>]
  member _.``non development topology fails closed``() =
    Assert.True(BrowserSecurity.validateSettings false validSettings |> Result.isError)

  [<Theory>]
  [<InlineData("http://LOCALHOST:8080")>]
  [<InlineData("http://localhost:8081")>]
  [<InlineData("http://localhost.:8080")>]
  [<InlineData("http://idp.localhost:8080")>]
  [<InlineData("http://127.0.0.1:8080")>]
  member _.``alternate keycloak topology fails closed``(origin) =
    Assert.True(BrowserSecurity.validateSettings true { validSettings with KeycloakOrigin = origin } |> Result.isError)

  [<Fact>]
  member _.``reviewed cookie hosts remain canonically distinct``() =
    let portal = Uri BrowserSecurity.expectedPortalOrigin
    let keycloak = Uri BrowserSecurity.expectedKeycloakOrigin
    Assert.False(String.Equals(portal.Host, keycloak.Host, StringComparison.OrdinalIgnoreCase))

  [<Theory>]
  [<InlineData("/")>]
  [<InlineData("/create")>]
  [<InlineData("/dispatch")>]
  [<InlineData("/assigned")>]
  member _.``allowlisted return route is accepted``(route) =
    Assert.True(BrowserSecurity.isAllowedReturnUrl route)

  [<Theory>]
  [<InlineData("https://example.invalid/")>]
  [<InlineData("//example.invalid/")>]
  [<InlineData("/%2f%2fexample.invalid")>]
  [<InlineData("/\\example.invalid")>]
  [<InlineData("/cases/00000000-0000-0000-0000-000000000001")>]
  member _.``unreviewed return route is rejected``(route) =
    Assert.False(BrowserSecurity.isAllowedReturnUrl route)

  [<Fact>]
  member _.``bounded store never evicts a live entry``() =
    let store = BoundedExpiringStore<string>(2, TimeSpan.FromMinutes 5.0)
    let first = store.TryAdd "first" |> Option.get
    let second = store.TryAdd "second" |> Option.get
    Assert.True(store.TryAdd("third").IsNone)
    Assert.Equal(Some "first", store.TryGet first)
    Assert.Equal(Some "second", store.TryGet second)
    Assert.Equal(2, store.Count)

  [<Fact>]
  member _.``bounded store consumes handles once``() =
    let store = BoundedExpiringStore<string>(1, TimeSpan.FromMinutes 5.0)
    let handle = store.TryAdd "value" |> Option.get
    Assert.Equal(Some "value", store.TryTake handle)
    Assert.True(store.TryTake(handle).IsNone)

  [<Fact>]
  member _.``bounded store replaces a reservation without changing its handle``() =
    let store = BoundedExpiringStore<string>(1, TimeSpan.FromMinutes 5.0)
    let handle = store.TryAdd "reserved" |> Option.get
    Assert.True(store.TryReplace(handle, "protected-state"))
    Assert.Equal(Some "protected-state", store.TryTake handle)

  [<Fact>]
  member _.``expired entries restore capacity``() =
    let mutable now = DateTimeOffset.Parse "2026-01-01T00:00:00Z"
    let store = BoundedExpiringStore<string>(1, TimeSpan.FromMinutes 5.0, fun () -> now)
    store.TryAdd "first" |> Option.get |> ignore
    now <- now.AddMinutes 6.0
    Assert.True(store.TryAdd("second").IsSome)
    Assert.Equal(1, store.Count)

  [<Fact>]
  member _.``parallel admissions cannot exceed capacity``() =
    let store = BoundedExpiringStore<int>(64, TimeSpan.FromMinutes 5.0)
    let admitted = ConcurrentBag<string>()
    Parallel.For(0, 256, fun value -> match store.TryAdd value with | Some handle -> admitted.Add handle | None -> ()) |> ignore
    Assert.Equal(64, admitted.Count)
    Assert.Equal(64, store.Count)

  [<Fact>]
  member _.``ticket store refuses the 129th live session without eviction``() = task {
    let concrete = BoundedTicketStore(128, TimeSpan.FromMinutes 15.0)
    let store = concrete :> ITicketStore
    let ticket =
      AuthenticationTicket(
        ClaimsPrincipal(ClaimsIdentity([ Claim("sub", "synthetic-user") ], "test")),
        AuthenticationProperties(),
        "PortalCookie")
    let handles = ResizeArray<string>()
    for _ in 1 .. 128 do
      let! handle = store.StoreAsync ticket
      handles.Add handle
    let! error = Assert.ThrowsAsync<InvalidOperationException>(fun () -> store.StoreAsync ticket :> Task)
    Assert.Equal("auth-capacity", error.Message)
    Assert.Equal(128, concrete.Count)
    let! first = store.RetrieveAsync handles[0]
    Assert.NotNull first
    let renewed =
      AuthenticationTicket(
        ClaimsPrincipal(ClaimsIdentity([ Claim("sub", "synthetic-renewed") ], "test")),
        AuthenticationProperties(),
        "PortalCookie")
    do! store.RenewAsync(handles[0], renewed)
    let! retrieved = store.RetrieveAsync handles[0]
    Assert.Equal("synthetic-renewed", retrieved.Principal.FindFirstValue "sub")
    Assert.Equal(128, concrete.Count)
  }

  [<Fact>]
  member _.``cursor is integrity and identity scoped``() =
    let now = DateTimeOffset.Parse "2026-01-01T00:00:00Z"
    let codec = CursorCodec(String('k', 32), fun () -> now)
    let encoded = codec.Encode { operation = "assigned-cases"; clinic = "clinic-a"; subject = "radiologist-a"; role = "radiologist"; position = "position"; issuedAt = now.ToUnixTimeSeconds() }
    Assert.Equal(Some "position", codec.TryDecode(encoded, "assigned-cases", "clinic-a", "radiologist-a", "radiologist"))
    Assert.True(codec.TryDecode(encoded, "assigned-cases", "clinic-b", "radiologist-a", "radiologist").IsNone)
    Assert.True(codec.TryDecode(encoded + "x", "assigned-cases", "clinic-a", "radiologist-a", "radiologist").IsNone)

  [<Fact>]
  member _.``expired cursor is rejected``() =
    let issued = DateTimeOffset.Parse "2026-01-01T00:00:00Z"
    let codecAtIssue = CursorCodec(String('k', 32), fun () -> issued)
    let encoded = codecAtIssue.Encode { operation = "cases"; clinic = "clinic-a"; subject = "dispatcher-a"; role = "dispatcher"; position = "position"; issuedAt = issued.ToUnixTimeSeconds() }
    let codecLater = CursorCodec(String('k', 32), fun () -> issued.AddMinutes 16.0)
    Assert.True(codecLater.TryDecode(encoded, "cases", "clinic-a", "dispatcher-a", "dispatcher").IsNone)
