namespace Aliss.CaseApi.Tests

open System
open System.Collections.Concurrent
open System.Security.Claims
open System.Threading.Tasks
open Microsoft.AspNetCore.Authentication
open Microsoft.AspNetCore.Authentication.Cookies
open Microsoft.AspNetCore.Authentication.OpenIdConnect
open Microsoft.AspNetCore.DataProtection
open Microsoft.AspNetCore.Http
open Microsoft.Extensions.DependencyInjection
open Microsoft.IdentityModel.Tokens
open Microsoft.IdentityModel.JsonWebTokens
open System.Text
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

  [<Fact>]
  member _.``Vite is explicit development only and Origins are exclusive``() =
    let vite = { validSettings with PortalOrigin = BrowserSecurity.vitePortalOrigin }
    Assert.True(BrowserSecurity.validateSettings true vite |> Result.isOk)
    Assert.True(BrowserSecurity.validateSettings false vite |> Result.isError)
    for settings in [ validSettings; vite ] do
      let services = ServiceCollection().AddSingleton<BrowserSecuritySettings>(settings).BuildServiceProvider()
      let ctx = DefaultHttpContext(RequestServices = services)
      for origin in [ settings.PortalOrigin; "null"; ""; "http://localhost:8080"; (if settings = vite then validSettings.PortalOrigin else vite.PortalOrigin) ] do
        ctx.Request.Headers.Origin <- origin
        Assert.Equal((origin = settings.PortalOrigin), BrowserSecurity.isExpectedOrigin ctx)
    for origin in [ "http://127.0.0.1:5173/"; "http://localhost:5173"; "http://127.0.0.1:5174"; "http://127.0.0.1:8080,http://127.0.0.1:5173" ] do
      Assert.True(BrowserSecurity.validateSettings true { validSettings with PortalOrigin = origin } |> Result.isError)

  [<Fact>]
  member _.``configured token handler validates literal subject and role``() = task {
    let options = OpenIdConnectOptions()
    BrowserSecurity.configureLiteralClaims options
    let key = SymmetricSecurityKey(Encoding.UTF8.GetBytes(String('k', 64)))
    let issuer = "https://synthetic.invalid"
    let handler = options.TokenHandler :?> JsonWebTokenHandler
    let token = handler.CreateToken(SecurityTokenDescriptor(
      Issuer = issuer, Audience = "synthetic", Expires = Nullable(DateTime.UtcNow.AddMinutes 1.0),
      Subject = ClaimsIdentity([ Claim("sub", "synthetic-subject"); Claim("role", "clinic-user"); Claim("clinic", "clinic-a") ]),
      SigningCredentials = SigningCredentials(key, SecurityAlgorithms.HmacSha256)))
    let parameters = options.TokenValidationParameters
    parameters.ValidIssuer <- issuer
    parameters.ValidAudience <- "synthetic"
    parameters.IssuerSigningKey <- key
    let! result = handler.ValidateTokenAsync(token, parameters)
    Assert.True(result.IsValid)
    let principal = ClaimsPrincipal(result.ClaimsIdentity)
    Assert.Equal("synthetic-subject", principal.FindFirstValue "sub")
    Assert.True(principal.IsInRole "clinic-user")
    Assert.Null(principal.FindFirst ClaimTypes.NameIdentifier)
    Assert.True(Program.identityFromPrincipal principal |> Result.isOk)
  }

  [<Fact>]
  member _.``reference state snapshots final properties binds purpose and consumes once``() =
    let inner = PropertiesDataFormat(EphemeralDataProtectionProvider().CreateProtector("test", "oidc"))
    let store = ReferenceStateFormat(inner, 64, TimeSpan.FromMinutes 5.0)
    let format = store :> ISecureDataFormat<AuthenticationProperties>
    let properties = AuthenticationProperties(RedirectUri = "/create")
    Assert.True(store.TryReserve("login", properties))
    properties.Items[".xsrf"] <- "synthetic-correlation"
    properties.Items["code_verifier"] <- "synthetic-verifier"
    let handle = format.Protect(properties, "purpose")
    Assert.Matches("^[A-Za-z0-9_-]{43}$", handle)
    properties.Items["code_verifier"] <- "mutated"
    Assert.Throws<InvalidOperationException>(fun () -> format.Protect(properties) |> ignore) |> ignore
    let recovered = format.Unprotect(handle, "purpose")
    Assert.Equal("synthetic-verifier", recovered.Items["code_verifier"])
    Assert.Equal("synthetic-correlation", recovered.Items[".xsrf"])
    Assert.True(store.IsKind(recovered, "login"))
    Assert.False(store.IsKind(recovered, "logout"))
    Assert.Null(format.Unprotect(handle, "purpose"))
    let logout = AuthenticationProperties()
    Assert.True(store.TryReserve("logout", logout))
    let logoutHandle = format.Protect logout
    Assert.True(store.IsKind(format.Unprotect(logoutHandle, null), "logout"))
    let other = AuthenticationProperties()
    Assert.True(store.TryReserve("login", other))
    let otherHandle = format.Protect(other, "one")
    Assert.Null(format.Unprotect(otherHandle, "two"))
    Assert.Null(format.Unprotect(otherHandle, "one"))

  [<Fact>]
  member _.``state reservation never renews shares capacity and rejects malformed or restarted handles``() =
    let mutable now = DateTimeOffset.Parse "2026-01-01T00:00:00Z"
    let inner = PropertiesDataFormat(EphemeralDataProtectionProvider().CreateProtector("test"))
    let store = ReferenceStateFormat(inner, 1, TimeSpan.FromMinutes 5.0, fun () -> now)
    let format = store :> ISecureDataFormat<AuthenticationProperties>
    let properties = AuthenticationProperties()
    Assert.True(store.TryReserve("login", properties))
    Assert.False(store.TryReserve("logout", AuthenticationProperties()))
    now <- now.AddMinutes 4.0
    let handle = format.Protect properties
    let restarted = ReferenceStateFormat(inner, 1, TimeSpan.FromMinutes 5.0) :> ISecureDataFormat<AuthenticationProperties>
    Assert.Null(restarted.Unprotect handle)
    now <- now.AddMinutes 1.0
    Assert.Null(format.Unprotect handle)
    let expired = AuthenticationProperties()
    Assert.True(store.TryReserve("logout", expired))
    now <- now.AddMinutes 5.0
    Assert.Throws<InvalidOperationException>(fun () -> format.Protect expired |> ignore) |> ignore
    for malformed in [ null; ""; "unknown"; String('a', 100000); String('!', 43); String('a', 43) ] do
      Assert.Null(format.Unprotect malformed)
    Assert.Throws<InvalidOperationException>(fun () -> format.Protect(AuthenticationProperties()) |> ignore) |> ignore

  [<Fact>]
  member _.``concurrent state consumption has exactly one winner``() =
    let inner = PropertiesDataFormat(EphemeralDataProtectionProvider().CreateProtector("test"))
    let store = ReferenceStateFormat(inner, 64, TimeSpan.FromMinutes 5.0)
    let format = store :> ISecureDataFormat<AuthenticationProperties>
    let properties = AuthenticationProperties()
    Assert.True(store.TryReserve("login", properties))
    let handle = format.Protect properties
    let winners = ConcurrentBag<AuthenticationProperties>()
    Parallel.For(0, 32, fun _ -> let value = format.Unprotect handle in if not (isNull value) then winners.Add value) |> ignore
    Assert.Single winners |> ignore
