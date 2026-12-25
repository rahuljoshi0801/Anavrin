import { useState } from "react";

export default function Login({
  apiBase = "",
  onSuccess,
  onSwitchToRegister,
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSubmitting(true);

    try {
      const response = await fetch(`${apiBase}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          email: email.trim(),
          password,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Unable to sign in. Please try again.");
      }

      if (onSuccess) {
        onSuccess(data);
      } else {
        window.location.href = "/";
      }
    } catch (err) {
      setError(err.message || "Something went wrong.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-body">
      <div className="login-card">
        <header>
          <p className="app-pill">Welcome back</p>
          <h1>Sign in to track your day</h1>
          <p className="app-subtitle">
            Already know what&apos;s on your plate? Sign in to jump straight
            into the daily reflection.
          </p>
        </header>

        <form onSubmit={handleSubmit} className="stacked-form">
          <label htmlFor="login-email">Email</label>
          <input
            id="login-email"
            type="email"
            name="email"
            autoComplete="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <label htmlFor="login-password">Password</label>
          <input
            id="login-password"
            type="password"
            name="password"
            autoComplete="current-password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />

          {error && (
            <p role="alert" className="auth-error">
              {error}
            </p>
          )}

          <button type="submit" disabled={submitting}>
            {submitting ? "Signing in..." : "Continue"}
          </button>
        </form>

        <p className="auth-note">
          New here?{" "}
          <a
            href="/register"
            onClick={(e) => {
              if (onSwitchToRegister) {
                e.preventDefault();
                onSwitchToRegister();
              }
            }}
          >
            Create an account
          </a>{" "}
          to start your daily check-ins.
        </p>
      </div>
    </div>
  );
}
