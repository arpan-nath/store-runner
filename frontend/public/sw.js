/* Service worker Store Runner : notifications Web Push uniquement (aucun cache). */

const DEFAULT_TITLE = "Store Runner";

function readPayload(data) {
  if (!data) return {};
  let text = "";
  try {
    text = data.text();
    const payload = JSON.parse(text);
    if (payload && typeof payload === "object") return payload;
  } catch {
    // Pas du JSON : le texte brut sert de message.
  }
  return { body: text };
}

const asText = (value) => (typeof value === "string" && value ? value : undefined);

self.addEventListener("push", (event) => {
  const payload = readPayload(event.data);
  event.waitUntil(
    self.registration.showNotification(asText(payload.title) ?? DEFAULT_TITLE, {
      body: asText(payload.body),
      tag: asText(payload.tag),
      data: { url: asText(payload.url) ?? "/" },
    }),
  );
});

function resolveTarget(url) {
  try {
    return new URL(url, self.location.origin);
  } catch {
    return new URL("/", self.location.origin);
  }
}

async function openTarget(target) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const match = windows.find((client) => {
    const url = new URL(client.url);
    return url.origin === target.origin && url.pathname === target.pathname;
  });
  return match ? match.focus() : self.clients.openWindow(target.href);
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openTarget(resolveTarget(event.notification.data?.url || "/")));
});
