"use client";

import { AuthSession, StaffUser } from "./types";

const TOKEN_KEY = "ht_token";
const STAFF_KEY = "ht_staff";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function getStoredStaff(): StaffUser | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(STAFF_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StaffUser;
  } catch {
    return null;
  }
}

export function saveSession(session: AuthSession): void {
  window.localStorage.setItem(TOKEN_KEY, session.token);
  window.localStorage.setItem(STAFF_KEY, JSON.stringify(session.staff));
}

export function clearSession(): void {
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem(STAFF_KEY);
}

type UnauthorizedHandler = () => void;
const unauthorizedHandlers = new Set<UnauthorizedHandler>();

/** Subscribe to global 401 events (token expired / disabled). */
export function onUnauthorized(handler: UnauthorizedHandler): () => void {
  unauthorizedHandlers.add(handler);
  return () => {
    unauthorizedHandlers.delete(handler);
  };
}

function emitUnauthorized(): void {
  unauthorizedHandlers.forEach((handler) => handler());
}

function isApiUrl(url: string): boolean {
  return url.includes("/api-proxy") || url.includes(":8000");
}

function isPublicAuthCall(url: string): boolean {
  return (
    url.includes("/auth/login") ||
    url.includes("/auth/setup") ||
    url.includes("/auth/status")
  );
}

let installed = false;

/**
 * Wrap window.fetch once so every request to the API carries the Bearer token
 * and any non-auth 401 clears the session and returns the user to login.
 * Existing components can keep calling fetch() unchanged.
 */
export function installAuthInterceptor(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
        ? input.toString()
        : input.url;

    const token = getToken();
    let nextInit = init;
    if (token && isApiUrl(url)) {
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined)
      );
      if (!headers.has("Authorization")) {
        headers.set("Authorization", `Bearer ${token}`);
      }
      nextInit = { ...(init ?? {}), headers };
    }

    const response = await originalFetch(input, nextInit);

    if (response.status === 401 && isApiUrl(url) && !isPublicAuthCall(url)) {
      clearSession();
      emitUnauthorized();
    }

    return response;
  };
}
