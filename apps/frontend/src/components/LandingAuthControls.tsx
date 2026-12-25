import { useEffect, useState } from "react";
import { navigate } from "astro:transitions/client";
import { Button } from "@sardrobe/react-components";
import { authClient } from "../scripts/auth-client";
import { loadSession, type SessionPayload } from "../scripts/session";
import { ThemeToggle } from "./ThemeMenu";
import { UserMenu } from "./UserMenu";

type LandingAuthControlsProps = {
  placement: "header" | "hero" | "closing" | "retry";
};

export function LandingAuthControls({ placement }: LandingAuthControlsProps) {
  const [session, setSession] = useState<SessionPayload | null>();
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Back from Google's page can restore the pending button from the page cache.
    const restore = () => setPending(false);
    window.addEventListener("pageshow", restore);
    void loadSession().then((nextSession) => {
      if (!cancelled) setSession(nextSession);
    });
    return () => {
      cancelled = true;
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  async function startGoogleSignIn() {
    if (pending) return;
    const notice = document.getElementById("sign-in-notice");
    if (notice) notice.textContent = "";
    setPending(true);

    try {
      const { data, error } = await authClient.signIn.social({
        provider: "google",
        callbackURL: "/app/",
        errorCallbackURL: "/auth/error/",
      });
      if (!error && data?.redirect && data.url) return;
    } catch {
      // A network failure may never reach the backend's sign-in audit.
      void import("@sentry/astro").then((sentry) => {
        sentry.captureMessage("auth.sign_in_start_failed", {
          level: "warning",
          tags: { provider: "google", category: "network" },
        });
      }).catch(() => { /* An offline browser may also fail to load telemetry. */ });
    }

    setPending(false);
    if (notice?.isConnected) {
      notice.textContent = "Couldn’t start Google sign-in. Please try again.";
      notice.scrollIntoView({ block: "nearest" });
    }
  }

  const user = session?.user;
  if (placement === "header") {
    if (session === undefined) return null;
    if (user) {
      return <UserMenu name={user.name} email={user.email} image={user.image} showOpenWardrobe showEmail />;
    }
    return (
      <>
        <ThemeToggle />
        <Button
          className="site-header__cta auth-action"
          size="md"
          type="button"
          aria-label="Sign in with Google"
          disabled={pending}
          aria-busy={pending}
          onClick={startGoogleSignIn}
        >
          <span>Sign in<span className="site-header__provider"> with Google</span></span>
        </Button>
      </>
    );
  }

  return (
    <Button
      className={placement === "closing" ? "closing__action auth-action" : "hero__action auth-action"}
      size="lg"
      type="button"
      disabled={pending}
      aria-busy={pending}
      onClick={user ? () => navigate("/app/") : startGoogleSignIn}
    >
      {user ? "Open your wardrobe" : placement === "retry" ? "Try again with Google" : "Sign in with Google"}
    </Button>
  );
}
