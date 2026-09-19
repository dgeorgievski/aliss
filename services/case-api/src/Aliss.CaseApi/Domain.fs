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
  let private uidChars (value: string) = value |> Seq.forall (fun c -> Char.IsDigit c || c = '.')
  let validateStudyUid (value: string) =
    not (String.IsNullOrWhiteSpace value) && value.Length <= 64 && uidChars value &&
    not (value.StartsWith ".") && not (value.EndsWith ".") && not (value.Contains "..")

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
