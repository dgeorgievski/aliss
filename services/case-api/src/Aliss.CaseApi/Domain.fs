namespace Aliss.CaseApi

open System

type Role = ClinicUser | Dispatcher | Radiologist | Administrator

type Identity = { Subject: string; Clinic: string; Role: Role }

type CaseState = AwaitingAssignment | Assigned of string

type Case = {
  Id: Guid
  Clinic: string
  StudyUid: string
  State: CaseState
  Creator: string
  Version: int64
}

module Domain =
  let private validUidComponent (segment: string) =
    segment.Length > 0 &&
    segment |> Seq.forall (fun c -> c >= '0' && c <= '9') &&
    (segment.Length = 1 || segment[0] <> '0')

  let validateStudyUid (value: string) =
    not (String.IsNullOrWhiteSpace value) &&
    value.Length <= 64 &&
    value.Split('.') |> Array.forall validUidComponent

  let assign subject caseItem =
    match caseItem.State with
    | AwaitingAssignment -> Ok { caseItem with State = Assigned subject; Version = caseItem.Version + 1L }
    | Assigned _ -> Error "invalid-transition"

  let parseRole = function
    | "clinic-user" -> Some ClinicUser
    | "dispatcher" -> Some Dispatcher
    | "radiologist" -> Some Radiologist
    | "administrator" -> Some Administrator
    | _ -> None
