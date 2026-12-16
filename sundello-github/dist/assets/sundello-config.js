/* Shared Span settings. Leave SPAN_BUSINESS_ID empty until it should go live. */
var SPAN_BUSINESS_ID = "2d5ff86e-c52d-4a91-bed8-a57ec815ed59";
var SPAN_BASE = "https://span.scaffold.site";
// SUN-01: empty preserves legacy behavior. A preview URL requires separate approval.
var SUNDELLO_CRM_ENDPOINT = "";
var SUNDELLO_CRM_PREVIEW_ORIGIN = "";

var SundelloLead = (function () {
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var PHONE = /^[0-9+().\-\s]+$/;

  var channels = ["ava-quote", "ava-customizer", "outpost-contact", "outpost-planner"];
  var pending = Object.create(null);

  function previewRequested() {
    return Boolean(text(SUNDELLO_CRM_ENDPOINT).trim() || text(SUNDELLO_CRM_PREVIEW_ORIGIN).trim());
  }

  function previewUrl() {
    if (!previewRequested()) return "";
    try {
      var url = new URL(SUNDELLO_CRM_ENDPOINT);
      var page = new URL(location.href);
      // This candidate is preview-only. Never switch the public website.
      if (page.origin !== SUNDELLO_CRM_PREVIEW_ORIGIN || page.protocol !== "https:" ||
          ["sundello.com", "www.sundello.com", "sundello.pages.dev"].indexOf(page.hostname) >= 0) return "";
      if (url.protocol !== "https:" || url.username || url.password ||
          url.pathname !== "/inquiries" || url.search || url.hash ||
          url.hostname === "sundello.com" || url.hostname === "www.sundello.com" ||
          url.hostname === "app.scaffold.site") return "";
      return url.href;
    } catch (error) { return ""; }
  }

  function enabled() {
    if (previewRequested()) return true;
    return typeof SPAN_BUSINESS_ID === "string" && SPAN_BUSINESS_ID.trim() !== "";
  }

  function text(value) {
    return value == null ? "" : String(value);
  }

  function problems(fields) {
    var name = text(fields.name).trim();
    var email = text(fields.email).trim();
    var phone = text(fields.phone).trim();
    var zip = text(fields.zip).trim();
    var notes = text(fields.notes).trim();

    if (!name) return { field: "name", message: "Add your name." };
    if (name.length > 120) return { field: "name", message: "Name must be 120 characters or fewer." };
    if (email && email.length > 200) return { field: "email", message: "Email must be 200 characters or fewer." };
    if (email && !EMAIL.test(email)) return { field: "email", message: "Enter a valid email." };
    if (phone && (phone.length < 7 || phone.length > 40 || !PHONE.test(phone) || !/\d/.test(phone))) {
      return { field: "phone", message: "Enter a phone number of 7 to 40 characters, with at least one digit. Digits, spaces, and + ( ) . - are fine." };
    }
    if (previewRequested() && phone && phone.replace(/\D/g, "").length < 7) return { field: "phone", message: "Enter a phone number with at least 7 digits." };
    if (!email && !phone) return { field: "email", message: "Add an email or a phone number." };
    if (!/^[A-Za-z0-9 \-]{3,12}$/.test(zip)) {
      return { field: "zip", message: "Enter a ZIP of 3 to 12 letters, digits, spaces, or hyphens." };
    }
    if (notes.length > 2000) return { field: "notes", message: "Notes must be 2,000 characters or fewer." };
    return null;
  }

  function finishes(collectionName, upgradeCount) {
    var name = text(collectionName).trim() || "Ava";
    var count = parseInt(upgradeCount, 10);
    if (!isFinite(count) || count < 0) count = 0;
    var line = name + ", " + count + (count === 1 ? " upgrade" : " upgrades");
    return line.length > 120 ? line.slice(0, 120) : line;
  }

  function fitShare(value) {
    var url = text(value).trim();
    if (!/^https?:\/\//i.test(url)) return "";
    if (url.length <= 500) return url;
    var noHash = url.split("#")[0];
    if (noHash.length <= 500 && /^https?:\/\//i.test(noHash)) return noHash;
    var noQuery = url.split("?")[0];
    if (noQuery.length <= 500 && /^https?:\/\//i.test(noQuery)) return noQuery;
    return "";
  }

  // Strip query parameters (including tracking tokens); keep the configuration fragment.
  // Never cut a configuration link into an invalid partial state.
  function previewShare(value) {
    var raw = text(value).trim();
    if (!raw) return "";
    try {
      var url = new URL(raw);
      url.search = "";
      if (url.protocol !== "https:" || url.origin !== location.origin ||
          url.username || url.password || url.href.length > 1200) return "";
      return url.href;
    } catch (error) { return ""; }
  }

  function utf8Length(value) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(value).length;
    return unescape(encodeURIComponent(value)).length;
  }

  function clip(value, max) {
    var out = text(value).trim();
    return out.length > max ? out.slice(0, max) : out;
  }

  function body(fields) {
    var issue = problems(fields);
    if (issue) return { ok: false, field: issue.field, message: issue.message };
    var payload = {
      name: clip(fields.name, 120),
      email: clip(fields.email, 200),
      phone: clip(fields.phone, 40),
      zip: clip(fields.zip, 12),
      notes: clip(fields.notes, 2000),
      collection: clip(fields.collection, 120),
      roof: clip(fields.roof, 120),
      layout: clip(fields.layout, 120),
      finishes: clip(fields.finishes, 120),
      shareLink: previewRequested() ? previewShare(fields.shareLink) : fitShare(fields.shareLink),
      company: text(fields.company)
    };
    // Do not silently shorten preview inquiries. The existing CRM details limit
    // is checked by the connector; the customer can shorten their note and retry.
    if (previewRequested()) {
      if ((text(fields.shareLink).trim() && !payload.shareLink) ||
          utf8Length(JSON.stringify(payload)) > 7800) {
        return { ok: false, field: "notes", message: "Shorten your note or configuration and try again." };
      }
      return { ok: true, body: payload };
    }
    var guard = 0;
    while (utf8Length(JSON.stringify(payload)) > 8000 && guard < 9000) {
      guard += 1;
      if (payload.company.length) {
        payload.company = payload.company.slice(0, payload.company.length - 1);
        continue;
      }
      if (payload.notes.length) {
        payload.notes = payload.notes.slice(0, payload.notes.length - 1);
        continue;
      }
      break;
    }
    if (utf8Length(JSON.stringify(payload)) > 8000) {
      return { ok: false, field: "notes", message: "Shorten the note and try again." };
    }
    return { ok: true, body: payload };
  }

  function postPreview(payload, channel) {
    var url = previewUrl();
    if (!url || typeof fetch !== "function" || channels.indexOf(channel) < 0 || typeof crypto === "undefined" ||
        typeof crypto.randomUUID !== "function") return Promise.resolve({ ok: false });
    var signature = JSON.stringify(payload);
    var item = pending[channel];
    // Keep the UUID for an unchanged retry after an uncertain response. Never
    // store contact data or the UUID in cookies or persistent browser storage.
    if (!item || item.signature !== signature) {
      item = { signature: signature, id: crypto.randomUUID() };
      pending[channel] = item;
    }
    if (item.request) return item.request;
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 15000);
    item.request = fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json" },
      credentials: "omit", redirect: "error", signal: controller.signal,
      body: JSON.stringify({ channel: channel, submissionId: item.id, payload: payload })
    }).then(function (response) {
      return response.json().then(function (data) {
        if ([200, 201, 202].indexOf(response.status) >= 0 && data && data.ok === true) {
          if (pending[channel] === item) delete pending[channel];
          return { ok: true };
        }
        return { ok: false, error: (response.status === 422 || response.status === 413) && data && data.error === "too_long" ? "too_long" : "retry" };
      });
    }).catch(function () { return { ok: false, error: "retry" }; }).finally(function () {
      clearTimeout(timer);
      item.request = null;
    });
    return item.request;
  }

  function post(payload, channel) {
    if (previewRequested()) return postPreview(payload, channel);
    if (!enabled() || typeof fetch !== "function") return Promise.resolve({ ok: false });
    var base = text(SPAN_BASE).replace(/\/$/, "") || "https://span.scaffold.site";
    var url = base + "/api/widget/intake?businessId=" + encodeURIComponent(SPAN_BUSINESS_ID.trim());
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (response) {
      return response.text().then(function (raw) {
        var data = null;
        try { data = raw ? JSON.parse(raw) : null; } catch (error) { data = null; }
        var leadId = data && data.leadId;
        if (response.status === 200 && data && data.ok === true && leadId != null && String(leadId) !== "") {
          return { ok: true, leadId: leadId };
        }
        return { ok: false };
      });
    }).catch(function () {
      return { ok: false };
    });
  }

  return {
    enabled: enabled,
    previewRequested: previewRequested,
    problems: problems,
    finishes: finishes,
    body: body,
    post: post
  };
})();
