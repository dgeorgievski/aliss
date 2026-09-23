namespace Aliss.CaseApi

open System
open System.Collections.Concurrent
open System.Security.Cryptography
open System.Text
open System.Text.Json
open System.Net.Http
open System.Threading
open System.Threading.Tasks
open Microsoft.AspNetCore.Authentication
open Microsoft.AspNetCore.Authentication.Cookies
open Microsoft.AspNetCore.Authentication.OpenIdConnect
open Microsoft.AspNetCore.Http
open Microsoft.Extensions.DependencyInjection

type BrowserSecuritySettings = {
  PortalOrigin: string
  KeycloakOrigin: string
  PublicIssuer: string
  InternalIssuer: string
  ClientId: string
  ClientSecret: string
  CursorKey: string
}

module BrowserSecurity =
  let expectedPortalOrigin = "http://127.0.0.1:8080"
  let vitePortalOrigin = "http://127.0.0.1:5173"
  let expectedKeycloakOrigin = "http://localhost:8080"
  let expectedPublicIssuer = expectedKeycloakOrigin + "/realms/aliss"
  let expectedInternalIssuer = "http://keycloak:8080/realms/aliss"

  let validateSettings isDevelopment settings =
    let errors = ResizeArray<string>()
    if not isDevelopment then errors.Add "The Stage 1 browser topology is Development-only."
    if settings.PortalOrigin <> expectedPortalOrigin && settings.PortalOrigin <> vitePortalOrigin then errors.Add "PortalOrigin must be the reviewed loopback origin."
    if settings.KeycloakOrigin <> expectedKeycloakOrigin then errors.Add "KeycloakOrigin must use its distinct reviewed loopback host."
    if settings.PublicIssuer <> expectedPublicIssuer then errors.Add "PublicIssuer must match the reviewed issuer."
    if settings.InternalIssuer <> expectedInternalIssuer then errors.Add "InternalIssuer must match the reviewed Compose endpoint."
    if settings.ClientId <> "aliss-portal-bff" then errors.Add "ClientId must be aliss-portal-bff."
    if String.IsNullOrWhiteSpace settings.ClientSecret || settings.ClientSecret.Length < 32 then errors.Add "ClientSecret must be injected and at least 32 characters."
    if String.IsNullOrWhiteSpace settings.CursorKey || settings.CursorKey.Length < 32 then errors.Add "CursorKey must be injected and at least 32 characters."
    if errors.Count = 0 then Ok settings else Error (String.concat " " errors)

  let isAllowedReturnUrl (value: string) =
    let allowed = set [ "/"; "/create"; "/dispatch"; "/assigned"; "/no-workflow"; "/signed-out" ]
    not (String.IsNullOrWhiteSpace value)
    && not (value.Contains('\\'))
    && not (value |> Seq.exists Char.IsControl)
    && allowed.Contains value

  let isExpectedOrigin (ctx: HttpContext) =
    let settings = ctx.RequestServices.GetRequiredService<BrowserSecuritySettings>()
    String.Equals(ctx.Request.Headers.Origin.ToString(), settings.PortalOrigin, StringComparison.Ordinal)

  let configureLiteralClaims (options: OpenIdConnectOptions) =
    options.MapInboundClaims <- false
    options.TokenValidationParameters.NameClaimType <- "sub"
    options.TokenValidationParameters.RoleClaimType <- "role"

  let randomHandle () =
    RandomNumberGenerator.GetBytes(32)
    |> Convert.ToBase64String
    |> fun value -> value.TrimEnd('=').Replace('+', '-').Replace('/', '_')

type OidcBackchannelHandler() =
  inherit DelegatingHandler(new HttpClientHandler(AllowAutoRedirect = false))

  static let publicOrigin = Uri("http://localhost:8080")
  static let internalOrigin = Uri("http://keycloak:8080")
  static let allowedPaths =
    set [
      "/realms/aliss/.well-known/openid-configuration"
      "/realms/aliss/protocol/openid-connect/token"
      "/realms/aliss/protocol/openid-connect/certs"
    ]

  override _.SendAsync(request: HttpRequestMessage, cancellationToken: CancellationToken) =
    let uri = request.RequestUri
    let isPublic =
      not (isNull uri)
      && Uri.Compare(uri, publicOrigin, UriComponents.SchemeAndServer, UriFormat.SafeUnescaped, StringComparison.Ordinal) = 0
    let isInternal =
      not (isNull uri)
      && Uri.Compare(uri, internalOrigin, UriComponents.SchemeAndServer, UriFormat.SafeUnescaped, StringComparison.Ordinal) = 0
    let allowed =
      (isPublic || isInternal)
      && allowedPaths.Contains uri.AbsolutePath
      && String.IsNullOrEmpty uri.Query
    if not allowed then
      Task.FromException<HttpResponseMessage>(InvalidOperationException "Unexpected OIDC backchannel endpoint.")
    else
      if isPublic then
        let builder = UriBuilder(uri)
        builder.Host <- "keycloak"
        builder.Port <- 8080
        request.RequestUri <- builder.Uri
      base.SendAsync(request, cancellationToken)

type private TimedEntry<'T> = { Value: 'T; ExpiresAt: DateTimeOffset }

type BoundedExpiringStore<'T>(capacity: int, lifetime: TimeSpan, ?clock: unit -> DateTimeOffset) =
  let now = defaultArg clock (fun () -> DateTimeOffset.UtcNow)
  let entries = ConcurrentDictionary<string, TimedEntry<'T>>()
  let gate = obj()

  member private _.PruneUnsafe(at: DateTimeOffset) =
    entries
    |> Seq.filter (fun pair -> pair.Value.ExpiresAt <= at)
    |> Seq.iter (fun pair -> entries.TryRemove(pair.Key) |> ignore)

  member this.TryAdd(value: 'T) =
    lock gate (fun () ->
      let current = now()
      this.PruneUnsafe current
      if entries.Count >= capacity then None
      else
        let rec add () =
          let handle = BrowserSecurity.randomHandle()
          if entries.TryAdd(handle, { Value = value; ExpiresAt = current.Add lifetime }) then Some handle else add()
        add())

  member this.TryTake(handle: string) =
    lock gate (fun () ->
      let current = now()
      this.PruneUnsafe current
      match entries.TryRemove handle with
      | true, entry when entry.ExpiresAt > current -> Some entry.Value
      | _ -> None)

  member this.TryGet(handle: string) =
    lock gate (fun () ->
      let current = now()
      this.PruneUnsafe current
      match entries.TryGetValue handle with
      | true, entry when entry.ExpiresAt > current -> Some entry.Value
      | _ -> None)

  member this.TryReplace(handle: string, value: 'T) =
    lock gate (fun () ->
      let current = now()
      this.PruneUnsafe current
      match entries.TryGetValue handle with
      | true, entry when entry.ExpiresAt > current ->
        entries[handle] <- { Value = value; ExpiresAt = entry.ExpiresAt }
        true
      | _ -> false)

  member this.Remove(handle: string) =
    lock gate (fun () -> entries.TryRemove handle |> ignore)

  member this.Count =
    lock gate (fun () -> this.PruneUnsafe(now()); entries.Count)

  member this.Remaining(predicate: 'T -> bool) =
    lock gate (fun () ->
      let current = now()
      this.PruneUnsafe current
      entries.Values
      |> Seq.filter (fun entry -> predicate entry.Value)
      |> Seq.map (fun entry -> entry.ExpiresAt - current)
      |> Seq.tryHead)

  member _.Capacity = capacity

/// A reservation is finalized once, at the framework's final properties serialization seam.
/// Values are protected immutable snapshots; the browser sees only the random reference.
type private OidcTransaction = { Kind: string; Purpose: string; Snapshot: string option }

type ReferenceStateFormat(inner: ISecureDataFormat<AuthenticationProperties>, capacity: int, lifetime: TimeSpan, ?clock: unit -> DateTimeOffset) =
  let store = BoundedExpiringStore<OidcTransaction>(capacity, lifetime, ?clock = clock)
  let gate = obj()
  let kindKey = "aliss.transaction.kind"
  let handleKey = "aliss.transaction.handle"
  let item (properties: AuthenticationProperties) key =
    if isNull properties then null else
      match properties.Items.TryGetValue key with | true, value -> value | _ -> null
  let validHandle (value: string) =
    not (isNull value) && value.Length = 43
    && value |> Seq.forall (fun c -> Char.IsAsciiLetterOrDigit c || c = '-' || c = '_')
  let protect (properties: AuthenticationProperties) purpose =
    lock gate (fun () ->
      let handle = item properties handleKey
      let kind = item properties kindKey
      if not (validHandle handle) then raise (InvalidOperationException "invalid-auth-transaction")
      match store.TryGet handle with
      | Some entry when entry.Kind = kind && entry.Snapshot.IsNone ->
        let snapshot = inner.Protect(properties, purpose)
        if store.TryReplace(handle, { entry with Purpose = purpose; Snapshot = Some snapshot }) then handle
        else raise (InvalidOperationException "invalid-auth-transaction")
      | _ -> raise (InvalidOperationException "invalid-auth-transaction"))
  let unprotect handle purpose =
    if not (validHandle handle) then null else
      lock gate (fun () ->
        match store.TryTake handle with
        | Some entry when String.Equals(entry.Purpose, purpose, StringComparison.Ordinal) ->
          match entry.Snapshot with
          | Some snapshot ->
            let properties = inner.Unprotect(snapshot, purpose)
            if item properties kindKey = entry.Kind && item properties handleKey = handle then properties else null
          | None -> null
        | _ -> null)

  member _.TryReserve(kind: string, properties: AuthenticationProperties) =
    if kind <> "login" && kind <> "logout" then invalidArg "kind" "Unknown authentication transaction."
    lock gate (fun () ->
      match store.TryAdd { Kind = kind; Purpose = null; Snapshot = None } with
      | Some handle ->
        properties.Items[kindKey] <- kind
        properties.Items[handleKey] <- handle
        true
      | None -> false)

  member _.IsKind(properties, kind) = item properties kindKey = kind
  member _.Count = store.Count
  interface ISecureDataFormat<AuthenticationProperties> with
    member _.Protect(properties) = protect properties null
    member _.Protect(properties, purpose) = protect properties purpose
    member _.Unprotect(handle) = unprotect handle null
    member _.Unprotect(handle, purpose) = unprotect handle purpose

type BoundedTicketStore(capacity: int, lifetime: TimeSpan) =
  let tickets = BoundedExpiringStore<AuthenticationTicket>(capacity, lifetime)

  interface ITicketStore with
    member _.StoreAsync(ticket) =
      match tickets.TryAdd ticket with
      | Some handle -> Task.FromResult handle
      | None -> Task.FromException<string>(InvalidOperationException "auth-capacity")

    member _.RenewAsync(handle, ticket) =
      if tickets.TryReplace(handle, ticket) then Task.CompletedTask
      else Task.FromException(InvalidOperationException "session-expired")

    member _.RetrieveAsync(handle) =
      Task.FromResult(
        match tickets.TryGet handle with
        | Some ticket -> ticket
        | None -> null)

    member _.RemoveAsync(handle) =
      tickets.Remove handle
      Task.CompletedTask

  member _.Count = tickets.Count
  member _.Capacity = tickets.Capacity
  member _.RemainingForEpoch(epoch: string) =
    if String.IsNullOrEmpty epoch then None
    else tickets.Remaining(fun ticket ->
      let claim = ticket.Principal.FindFirst "session_epoch"
      not (isNull claim) && claim.Value = epoch)


type CursorPayload = {
  operation: string
  clinic: string
  subject: string
  role: string
  position: string
  issuedAt: int64
}

type CursorCodec(secret: string, ?clock: unit -> DateTimeOffset) =
  let key = Encoding.UTF8.GetBytes secret
  let now = defaultArg clock (fun () -> DateTimeOffset.UtcNow)
  let encodeBytes (bytes: byte array) = Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
  let decodeBytes (value: string) =
    let normalized = value.Replace('-', '+').Replace('_', '/')
    let padded = normalized + String('=', (4 - normalized.Length % 4) % 4)
    Convert.FromBase64String padded
  let sign (bytes: byte array) = HMACSHA256.HashData(key, bytes)

  member _.Encode(payload: CursorPayload) =
    let body = JsonSerializer.SerializeToUtf8Bytes payload
    encodeBytes body + "." + encodeBytes (sign body)

  member _.TryDecode(value: string, operation: string, clinic: string, subject: string, role: string) =
    try
      match value.Split('.') with
      | [| bodyPart; signaturePart |] ->
        let body = decodeBytes bodyPart
        let expected = sign body
        let actual = decodeBytes signaturePart
        if not (CryptographicOperations.FixedTimeEquals(expected, actual)) then None else
          let payload = JsonSerializer.Deserialize<CursorPayload> body
          let age = now().ToUnixTimeSeconds() - payload.issuedAt
          if payload.operation = operation && payload.clinic = clinic && payload.subject = subject && payload.role = role && age >= 0L && age <= 900L
          then Some payload.position else None
      | _ -> None
    with _ -> None
