import { CircleAlert, Loader2 } from "lucide-react";
import AuthScreen from "./components/AuthScreen";
import Studio from "./components/Studio";
import { signOut, useSession } from "./lib/auth";
import { supabaseConfigError } from "./lib/supabase";

export default function App() {
  const { session, loading } = useSession();

  if (supabaseConfigError) return <ConfigErrorScreen message={supabaseConfigError} />;
  if (loading) return <SessionSplash />;
  if (!session) return <AuthScreen />;

  return (
    <Studio
      userId={session.user.id}
      email={session.user.email ?? "your account"}
      onSignOut={signOut}
    />
  );
}

function SessionSplash() {
  return (
    <main
      className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background"
      aria-busy="true"
    >
      <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
      <p role="status" className="text-sm text-muted-foreground">
        Checking your session…
      </p>
    </main>
  );
}

function ConfigErrorScreen({ message }: { message: string }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6">
      <div
        role="alert"
        className="w-full max-w-md rounded-xl border border-destructive/40 bg-panel p-6"
      >
        <div className="flex items-start gap-3">
          <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
          <div>
            <h1 className="font-heading text-sm font-semibold text-foreground">
              Supabase isn&rsquo;t connected
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{message}</p>
          </div>
        </div>
      </div>
    </main>
  );
}
