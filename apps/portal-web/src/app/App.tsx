import { roleLabel } from "./presentation";
import { ReportPage } from "../features/reporting/ReportPage";
import { ClinicCasesPage } from "../features/reporting/ClinicCasesPage";
import { Navigate, NavLink, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "../auth/AuthContext";
import { UploadStudyPage } from "../features/upload/UploadStudyPage";
import { CreateCasePage } from "../features/create-case/CreateCasePage";
import { DispatchPage } from "../features/dispatch/DispatchPage";
import { AssignedCasesPage } from "../features/assigned-cases/AssignedCasesPage";
import { CaseDetailPage } from "../features/assigned-cases/CaseDetailPage";

function Login() {
  const { session } = useAuth();
  if (!session) return <p role="status">Loading session…</p>;
  if (session.authenticated)
    return <Navigate to={session.landingRoute} replace />;
  return (
    <section>
      <h1>Aliss synthetic case workflow</h1>
      <p>
        Use a seeded local Keycloak identity. This portal does not collect
        passwords.
      </p>
      <form method="post" action="/auth/login">
        <input
          type="hidden"
          name="__RequestVerificationToken"
          value={session.antiforgeryToken}
        />
        <input type="hidden" name="returnUrl" value="/" />
        <button type="submit">Sign in with Keycloak</button>
      </form>
    </section>
  );
}

function Guard({
  role,
  children,
}: {
  role: string;
  children: React.ReactNode;
}) {
  const { session } = useAuth();
  if (!session?.authenticated) return <Navigate to="/" replace />;
  if (session.role !== role)
    return <Navigate to={session.landingRoute} replace />;
  return children;
}

function Shell() {
  const { session, masked, beginLogout } = useAuth();
  if (masked || !session)
    return (
      <main>
        <p role="status">Checking session…</p>
      </main>
    );
  return (
    <main>
      <header>
        <strong>Aliss</strong>
        {session.authenticated && (
          <>
            <span>Signed in as {roleLabel[session.role]}</span>
            <nav aria-label="Workflow">
              {session.role === "clinic-user" && (
                <>
                  <NavLink to="/upload">Upload study</NavLink>
                  <NavLink to="/create">Create case</NavLink>
                  <NavLink to="/clinic-cases">Clinic cases</NavLink>
                </>
              )}
              {session.role === "dispatcher" && (
                <NavLink to="/dispatch">Dispatch</NavLink>
              )}
              {session.role === "radiologist" && (
                <NavLink to="/assigned">Assigned cases</NavLink>
              )}
            </nav>
            <form
              method="post"
              action="/auth/logout"
              onSubmit={(event) => {
                event.preventDefault();
                // Firefox defers native submission. Keep the submitting form
                // connected outside React's protected subtree until navigation.
                const submission = event.currentTarget.cloneNode(
                  true,
                ) as HTMLFormElement;
                submission.hidden = true;
                document.body.append(submission);
                beginLogout();
                submission.submit();
              }}
            >
              <input
                type="hidden"
                name="__RequestVerificationToken"
                value={session.antiforgeryToken}
              />
              <button type="submit">Sign out</button>
            </form>
          </>
        )}
      </header>
      <Routes>
        <Route path="/" element={<Login />} />
        <Route
          path="/clinic-cases"
          element={
            <Guard role="clinic-user">
              <ClinicCasesPage />
            </Guard>
          }
        />
        <Route
          path="/cases/:caseId/report"
          element={
            session.authenticated &&
            ["radiologist", "clinic-user"].includes(session.role) ? (
              <ReportPage />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route
          path="/upload"
          element={
            <Guard role="clinic-user">
              <UploadStudyPage />
            </Guard>
          }
        />
        <Route
          path="/create"
          element={
            <Guard role="clinic-user">
              <CreateCasePage />
            </Guard>
          }
        />
        <Route
          path="/dispatch"
          element={
            <Guard role="dispatcher">
              <DispatchPage />
            </Guard>
          }
        />
        <Route
          path="/assigned"
          element={
            <Guard role="radiologist">
              <AssignedCasesPage />
            </Guard>
          }
        />
        <Route
          path="/cases/:caseId"
          element={
            <Guard role="radiologist">
              <CaseDetailPage />
            </Guard>
          }
        />
        <Route
          path="/no-workflow"
          element={
            <section>
              <h1>No case workflow</h1>
              <p>Your role has no case operations in this demonstration.</p>
            </section>
          }
        />
        <Route
          path="/signed-out"
          element={
            <section>
              <h1>Signed out</h1>
              <a href="/">Return to sign in</a>
            </section>
          }
        />
        <Route
          path="/error"
          element={
            <section>
              <h1>Sign-in could not be completed</h1>
              <p>Try signing in again.</p>
              <a href="/">Return to sign in</a>
            </section>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </main>
  );
}

export function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}
