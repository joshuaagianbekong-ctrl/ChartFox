/* ==========================================================
   CHARTFOX AUTH FIX
   Fixes: "Chatbot.register is not a function"
          "Chatbot.login is not a function"

   HOW TO USE
   1. Put this file in the same folder as chartfox.html and chatbot.js
   2. In chartfox.html add this line RIGHT AFTER the chatbot.js script tag:
          <script src="chartfox-auth-fix.js"></script>
   3. Redeploy to Vercel.

   It matches your worker.js routes exactly:
   /api/auth/register, /api/auth/login, /api/auth/me, /api/auth/logout,
   /api/billing/*, /api/conversations/*
   ========================================================== */
(function () {
  var C = window.Chatbot;
  if (!C) {
    console.error("ChartFox auth fix: chatbot.js must load BEFORE this file.");
    return;
  }

  var TOKEN_KEY = "chartfox_token";
  var EMAIL_KEY = "chartfox_email";

  function base() {
    return String(C.API_URL || "").replace(/\/$/, "");
  }

  // ---------- token storage ----------
  C.getToken = function () {
    try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; }
  };
  C.setSession = function (token, email) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      if (email) localStorage.setItem(EMAIL_KEY, email);
    } catch (e) {}
  };
  C.clearSession = function () {
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(EMAIL_KEY);
    } catch (e) {}
  };
  C.isSignedIn = function () { return !!C.getToken(); };
  C.currentEmail = function () {
    try { return localStorage.getItem(EMAIL_KEY) || ""; } catch (e) { return ""; }
  };
  C.conversationId = C.conversationId || "";

  // ---------- generic API call ----------
  C.api = async function (path, method, body) {
    var headers = { "Content-Type": "application/json" };
    var token = C.getToken();
    if (token) headers.Authorization = "Bearer " + token;

    var res;
    try {
      res = await fetch(base() + path, {
        method: method || "GET",
        headers: headers,
        body: body ? JSON.stringify(body) : undefined
      });
    } catch (e) {
      throw new Error("Network error. Check your internet and try again.");
    }

    var data = {};
    try { data = await res.json(); } catch (e) {}

    if (!res.ok) {
      var err = new Error(data.error || "Request failed (" + res.status + ").");
      err.status = res.status;
      err.code = data.code;
      err.data = data;
      throw err;
    }
    return data;
  };

  function checkCredentials(email, password) {
    email = String(email || "").trim().toLowerCase();
    password = String(password || "");
    if (!email || email.indexOf("@") < 1) throw new Error("Enter a valid email address.");
    return { email: email, password: password };
  }

  // ---------- auth ----------
  C.register = async function (email, password) {
    var c = checkCredentials(email, password);
    if (c.password.length < 8) throw new Error("Password must be at least 8 characters.");
    var data = await C.api("/api/auth/register", "POST", c);
    C.setSession(data.token, data.user && data.user.email);
    return data;
  };

  C.googleLogin = async function (credential) {
    var data = await C.api("/api/auth/google", "POST", { credential: credential });
    C.setSession(data.token, data.user && data.user.email);
    return data;
  };

  C.login = async function (email, password) {
    var c = checkCredentials(email, password);
    if (!c.password) throw new Error("Enter your password.");
    var data = await C.api("/api/auth/login", "POST", c);
    C.setSession(data.token, data.user && data.user.email);
    return data;
  };

  C.me = async function () {
    if (!C.getToken()) return null;
    try {
      return await C.api("/api/auth/me", "GET");
    } catch (e) {
      if (e.status === 401) C.clearSession();
      return null;
    }
  };

  C.logout = async function () {
    try { if (C.getToken()) await C.api("/api/auth/logout", "POST"); } catch (e) {}
    C.clearSession();
    C.conversationId = "";
    C.conversationHistory = [];
  };

  // ---------- billing ----------
  C.billingStatus = function () { return C.api("/api/billing/status", "GET"); };
  C.checkout = function () { return C.api("/api/billing/checkout", "POST", {}); };
  C.verifyPayment = function (reference) {
    return C.api("/api/billing/verify", "POST", { reference: reference });
  };


  // ---------- names the page uses for account + Plus payment ----------
  C.accountMe = async function () {
    try {
      return await C.api("/api/auth/me", "GET");
    } catch (e) {
      if (e.status === 401) C.clearSession();
      throw e;
    }
  };
  C.verifyPlusPayment = function (reference) { return C.verifyPayment(reference); };
  C.startPlusCheckout = async function () {
    if (!C.getToken()) throw new Error("Please sign in first.");
    var data = await C.checkout();
    if (!data || !data.authorizationUrl) throw new Error("Could not start payment.");
    window.location.href = data.authorizationUrl;
    return data;
  };

  // ---------- saved conversations ----------
  C.listConversations = async function () {
    var d = await C.api("/api/conversations", "GET");
    return d.conversations || [];
  };
  C.loadConversation = async function (id) {
    var d = await C.api("/api/conversations/" + encodeURIComponent(id), "GET");
    C.conversationId = id;
    return d;
  };
  C.deleteConversation = function (id) {
    if (id === C.conversationId) C.conversationId = "";
    return C.api("/api/conversations/" + encodeURIComponent(id), "DELETE");
  };

  // ---------- chat: now sends the login token + conversation id ----------
  C.askCloudflare = async function (message) {
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timeoutId;
    if (controller) timeoutId = setTimeout(function () { controller.abort(); }, C.requestTimeoutMs);

    try {
      var headers = { "Content-Type": "application/json" };
      var token = C.getToken();
      if (token) headers.Authorization = "Bearer " + token;

      var payload = { message: message };
      if (token) {
        if (C.conversationId) payload.conversationId = C.conversationId;
      } else {
        payload.history = C.conversationHistory.slice(-C.maxHistoryMessages);
      }

      var response = await fetch(base() + "/api/chat", {
        method: "POST",
        headers: headers,
        body: JSON.stringify(payload),
        signal: controller ? controller.signal : undefined
      });

      var data;
      try { data = await response.json(); }
      catch (_) { throw new Error("Cloudflare returned an invalid response."); }

      if (response.status === 401 && token) C.clearSession();

      if (!response.ok) {
        // Limit reached: keep the worker message, UI can read C.lastLimit
        if (data.code === "LIMIT_REACHED") {
          C.lastLimit = data;
          return "🔒 " + data.error;
        }
        throw new Error(data.error || "Cloudflare request failed (" + response.status + ").");
      }

      var answer = data.reply || data.response || data.result;
      if (typeof answer !== "string" || !answer.trim()) {
        throw new Error("The AI returned an empty response.");
      }

      if (data.conversationId) C.conversationId = data.conversationId;
      C.lastUsage = data.usage || null;

      C.conversationHistory.push(
        { role: "user", content: message },
        { role: "assistant", content: answer }
      );
      C.conversationHistory = C.conversationHistory.slice(-C.maxHistoryMessages);

      return answer.trim();
    } catch (error) {
      if (error && error.name === "AbortError") {
        return "⏳ ChartBot is taking too long to respond. Please try again.";
      }
      console.error("ChartBot Cloudflare AI error:", error);
      return "⚠️ I couldn't reach Cloudflare AI. " + (error.message || "Check your internet connection and try again.");
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  };

  // New Chat should also start a fresh saved conversation
  var oldClear = C.clearConversation;
  C.clearConversation = function () {
    C.conversationId = "";
    if (typeof oldClear === "function") oldClear.call(C);
    else C.conversationHistory = [];
  };

  window.chatbot = C;
  console.log("ChartFox auth fix loaded:", typeof C.register, typeof C.login);
})();
