/* ==========================================================
   CHARTBOT - CLOUDFLARE WORKERS AI EDITION
   Local: mathematics engine only
   Cloud: all other conversation and assistant features
   ========================================================== */

(function (root, factory) {
  const Chatbot = factory();

  if (typeof module === "object" && module.exports) {
    module.exports = Chatbot;
  } else {
    root.Chatbot = Chatbot;
    root.chatbot = Chatbot;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const Chatbot = {
    // CHANGE THIS after deploying worker.js.
    // Example: https://chartbot-ai.YOUR-SUBDOMAIN.workers.dev
    API_URL: "https://chartfox-ai.agianbekongjoshua.workers.dev/",

    // Keep a short conversation history so ChartBot can remember context.
    conversationHistory: [],
    maxHistoryMessages: 16,
    requestTimeoutMs: 60000,

    emptyMessageResponse: "Your message is empty. Please type something so I can help you! 😊",

    random(items) {
      return items[Math.floor(Math.random() * items.length)];
    },

formatPolynomial(poly) {
  const terms = [];

  for (let i = poly.length - 1; i >= 0; i--) {
    let coefficient = Number(poly[i].toFixed(10));

    if (Math.abs(coefficient) < 1e-10) continue;

    const absolute = Math.abs(coefficient);

    let variable = "";

    if (i === 1) variable = "x";
    if (i > 1) variable = `x^${i}`;

    let value = "";

    if (i === 0 || absolute !== 1) {
      value += absolute;
    }

    value += variable;

    if (!terms.length) {
      terms.push(coefficient < 0 ? "-" + value : value);
    } else {
      terms.push(
        coefficient < 0 ? "- " + value : "+ " + value
      );
    }
  }

  return terms.join(" ") || "0";
},

// ============================================
// POLYNOMIAL EXPRESSION PARSER
// Supports x, powers, brackets and arithmetic
// ============================================

parsePolynomial(expression) {

  let input = String(expression)
    .toLowerCase()
    .replace(/−/g, "-")
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .replace(/\s+/g, "");

  // Convert implicit multiplication: 2x, 2(x+1), x(x+1)
  input = input.replace(
    /(\d|\)|x)(?=x|\()/g, "$1*"
  );

  input = input.replace(
    /(x|\))(?=\d)/g, "$1*"
  );

  const tokens = input.match(
    /(?:\d+\.?\d*|\.\d+)|x|\*\*|[()+\-*/^]/g
  );

  if (!tokens || tokens.join("") !== input) {
    throw new Error("Invalid mathematical expression.");
  }

  let position = 0;

  const clean = poly => {
    while (poly.length > 1 &&
      Math.abs(poly[poly.length - 1]) < 1e-10) {
      poly.pop();
    }
    return poly;
  };

  const add = (a, b, sign = 1) => {
    const result = [];

    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      result[i] = (a[i] || 0) + sign * (b[i] || 0);
    }

    return clean(result);
  };

  const multiply = (a, b) => {
    if (a.length + b.length > 30) {
      throw new Error("Expression is too large.");
    }

    const result = Array(a.length + b.length - 1).fill(0);

    a.forEach((v, i) => {
      b.forEach((w, j) => {
        result[i + j] += v * w;
      });
    });

    return clean(result);
  };

  const primary = () => {
    const token = tokens[position];

    if (token === "+") {
      position++;
      return primary();
    }

    if (token === "-") {
      position++;
      return primary().map(v => -v);
    }

    if (token === "(") {
      position++;

      const value = addition();

      if (tokens[position] !== ")") {
        throw new Error("Missing closing bracket.");
      }

      position++;
      return value;
    }

    if (token === "x") {
      position++;
      return [0, 1];
    }

    if (token !== undefined && !isNaN(Number(token))) {
      position++;
      return [Number(token)];
    }

    throw new Error("Invalid expression.");
  };

  const power = () => {
    let value = primary();

    if (tokens[position] === "^" ||
        tokens[position] === "**") {

      position++;

      const exponent = primary();

      if (exponent.length !== 1 ||
          !Number.isInteger(exponent[0]) ||
          exponent[0] < 0 ||
          exponent[0] > 10) {
        throw new Error("Only non-negative integer powers up to 10 are supported.");
      }

      let result = [1];

      for (let i = 0; i < exponent[0]; i++) {
        result = multiply(result, value);
      }

      value = result;
    }

    return value;
  };

  const multiplication = () => {
    let value = power();

    while (["*", "/"].includes(tokens[position])) {
      const operator = tokens[position++];
      const right = power();

      if (operator === "*") {
        value = multiply(value, right);
      } else {
        if (right.length !== 1 || right[0] === 0) {
          throw new Error("Division must be by a non-zero constant.");
        }

        value = value.map(v => v / right[0]);
      }
    }

    return value;
  };

  const addition = () => {
    let value = multiplication();

    while (tokens[position] === "+" ||
           tokens[position] === "-") {

      const operator = tokens[position++];
      const right = multiplication();

      value = add(value, right, operator === "+" ? 1 : -1);
    }

    return value;
  };

  const result = addition();

  if (position !== tokens.length) {
    throw new Error("Unexpected mathematical symbol.");
  }

  if (result.some(v => !Number.isFinite(v))) {
    throw new Error("Invalid calculation.");
  }

  return clean(result);
},

// ============================================
// SAFE ARITHMETIC CALCULATOR
// ============================================

calculateExpression(expression) {
  try {
    const result = this.parsePolynomial(expression);

    if (result.length > 1) return null;

    return Number(result[0].toFixed(10));
  } catch (error) {
    return null;
  }
},

// ============================================
// DIFFERENTIATION
// ============================================

differentiate(expression) {
  try {
    const poly = this.parsePolynomial(expression);
    const derivative = [0];

    for (let i = 1; i < poly.length; i++) {
      derivative[i - 1] = poly[i] * i;
    }

    return `DIFFERENTIATION

Original function:
f(x) = ${this.formatPolynomial(poly)}

Apply the power rule:
d/dx (ax^n) = anx^(n-1)

Differentiate each term:

Final answer:
f'(x) = ${this.formatPolynomial(derivative)}`;
  } catch (error) {
    return "I couldn't differentiate that expression. Try something like:\n\nDifferentiate x^2 + 3x + 5";
  }
},

// ============================================
// INTEGRATION
// ============================================

integrate(expression) {
  try {
    const poly = this.parsePolynomial(expression);
    const integral = [0];

    for (let i = 0; i < poly.length; i++) {
      integral[i + 1] = poly[i] / (i + 1);
    }

    return `INTEGRATION

Original function:
f(x) = ${this.formatPolynomial(poly)}

Apply the power rule:
∫ ax^n dx = ax^(n+1)/(n+1) + C

Integrate each term:

Final answer:
∫ f(x) dx = ${this.formatPolynomial(integral)} + C`;
  } catch (error) {
    return "I couldn't integrate that expression. Try:\n\nIntegrate 2x + 4\n\nOr:\n\nFind the integral of x^2 + 3x";
  }
},

// ============================================
// LINEAR EQUATION SOLVER
// ============================================

solveEquation(question) {
  try {
    const sides = question.split("=");

    if (sides.length !== 2) return null;

    const left = this.parsePolynomial(sides[0]);
    const right = this.parsePolynomial(sides[1]);

    const result = [];

    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      result[i] = (left[i] || 0) - (right[i] || 0);
    }

    if (result.length > 2) {
      return "I currently support linear equations only. Try an equation such as 2x + 5 = 15.";
    }

    const a = result[1] || 0;
    const b = result[0] || 0;

    if (Math.abs(a) < 1e-10) {
      return Math.abs(b) < 1e-10
        ? "This equation has infinitely many solutions."
        : "This equation has no solution.";
    }

    const answer = -b / a;

    return `ALGEBRA: SOLVING FOR x

Given:
${sides[0]} = ${sides[1]}

Collect like terms:
${Number(a.toFixed(10))}x = ${Number((-b).toFixed(10))}

Divide both sides by ${Number(a.toFixed(10))}:

x = ${Number((-b).toFixed(10))} ÷ ${Number(a.toFixed(10))}

Final answer:
x = ${Number(answer.toFixed(10))}`;

  } catch (error) {
    return null;
  }
},

  numberWordsToDigits: function(value) {
    // Convert spoken number words to digits (never the reverse).
    const words = {
      zero: '0', one: '1', two: '2', three: '3', four: '4',
      five: '5', six: '6', seven: '7', eight: '8', nine: '9',
      ten: '10', eleven: '11', twelve: '12', thirteen: '13',
      fourteen: '14', fifteen: '15', sixteen: '16',
      seventeen: '17', eighteen: '18', nineteen: '19',
      twenty: '20', thirty: '30', forty: '40', fifty: '50',
      sixty: '60', seventy: '70', eighty: '80', ninety: '90'
    };
    return String(value).replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\b/gi,
      word => words[word.toLowerCase()]);
  },

  calculate: function(a, operator, b) {
    let result;
    switch (operator) {
      case '+': result = a + b; break;
      case '-': result = a - b; break;
      case '*': case 'x': case '×': result = a * b; break;
      case '/': case '÷':
        if (b === 0) return 'You cannot divide by zero.';
        result = a / b; break;
      case '%':
        if (b === 0) return 'You cannot find a remainder using zero.';
        result = a % b; break;
      default: return 'I could not recognize that arithmetic operator.';
    }
    return `🧮 ${a} ${operator} ${b} = ${Number(result.toFixed(10))}`;
  },

  mathematicsSolver: function(input) {
    let q = String(input || '').trim()
      .replace(/−/g, '-')
      .replace(/[×·]/g, '*')
      .replace(/÷/g, '/')
      .replace(/²/g, '^2')
      .replace(/³/g, '^3');
    if (!q) return 'Please enter a mathematics question.';
    q = this.numberWordsToDigits(q);
    const lower = q.toLowerCase();
    let m;

    // Calculus is checked before ordinary arithmetic.
    m = lower.match(/(?:differentiate(?:\s+the\s+function)?|find\s+the\s+derivative\s+of|derivative\s+of|d\s*\/\s*dx)\s*(?:f\s*\(\s*x\s*\)\s*=)?\s*(.+)$/i);
    if (m) return this.differentiate(m[1].replace(/[?.]+$/, '').trim());
    m = lower.match(/(?:integrate|integration\s+of|find\s+the\s+integral\s+of|integral\s+of|evaluate\s+the\s+integral\s+of)\s*(?:f\s*\(\s*x\s*\)\s*=)?\s*(.+)$/i);
    if (m) return this.integrate(m[1].replace(/[?.]+$/, '').trim());

    // Square roots: "square root of 5", "sqrt(5)", "√5".
    m = q.match(/(?:square\s*root\s*of|sqrt\s*\(?|√)\s*(-?\d+(?:\.\d+)?)\s*\)?/i);
    if (m) {
      const n = Number(m[1]);
      if (n < 0) return 'A negative number has no real square root.';
      const ans = Math.sqrt(n);
      return `SQUARE ROOT\n\nQuestion: √${n}\n\nWe need a number which, when multiplied by itself, gives ${n}.\n\n√${n} = ${ans}\n\nFinal answer: ${ans}`;
    }

    // Percentage of a number, in either word or symbol form.
    m = q.match(/(?:what\s+is\s+)?(-?\d+(?:\.\d+)?)\s*(?:%|percent|per\s+cent)\s*(?:of)\s*(-?\d+(?:\.\d+)?)/i);
    if (!m) m = q.match(/(?:find|calculate)\s+(-?\d+(?:\.\d+)?)\s+percent\s+of\s+(-?\d+(?:\.\d+)?)/i);
    if (m) {
      const pct = Number(m[1]), amount = Number(m[2]);
      const answer = pct / 100 * amount;
      return `PERCENTAGE CALCULATION\n\nQuestion: ${pct}% of ${amount}\n\nStep 1: Convert the percentage to a decimal.\n${pct} ÷ 100 = ${pct / 100}\n\nStep 2: Multiply by the amount.\n${pct / 100} × ${amount} = ${answer}\n\nFinal answer: ${answer}`;
    }

    // Percentage change.
    m = q.match(/(-?\d+(?:\.\d+)?)\s+(increase|decrease|discount|reduction)\s+(?:by\s+)?(\d+(?:\.\d+)?)\s*%/i);
    if (m) {
      const amount = Number(m[1]), pct = Number(m[3]);
      const change = amount * pct / 100;
      const down = /decrease|discount|reduction/i.test(m[2]);
      return `PERCENTAGE ${down ? 'DECREASE' : 'INCREASE'}\n\nOriginal amount: ${amount}\nPercentage: ${pct}%\nChange: ${amount} × ${pct} ÷ 100 = ${change}\n\nFinal answer: ${down ? amount - change : amount + change}`;
    }

    // Spoken exponent forms and squared/cubed.
    q = q.replace(/raised\s+to\s+the\s+power\s+of|to\s+the\s+power\s+of/gi, '^')
      .replace(/\bsquared\b/gi, '^2').replace(/\bcubed\b/gi, '^3');

    // Linear equation: remove instruction words, then solve both sides.
    if (q.includes('=')) {
      const equation = q.replace(/^\s*(?:please\s+)?(?:solve|find|calculate|work\s+out|what\s+is)\s*/i, '')
        .replace(/\bthe\s+equation\b/gi, '').replace(/[?]/g, '').replace(/\s+/g, '');
      if (/x/i.test(equation)) {
        const solved = this.solveEquation(equation);
        if (solved !== null) return solved;
      }
    }

    // Convert spoken arithmetic operators. Keep this restricted to math words.
    let expression = q.toLowerCase()
      .replace(/^\s*(?:what\s+is|what's|calculate|evaluate|compute|work\s+out|find|solve)\s*/i, '')
      .replace(/\bhow\s+much\s+is\b/gi, '')
      .replace(/\bplus\b/gi, '+')
      .replace(/\b(?:minus|subtract|take\s+away)\b/gi, '-')
      .replace(/\b(?:multiplied\s+by|multiply\s+by|times)\b/gi, '*')
      .replace(/\b(?:divided\s+by|divide\s+by)\b/gi, '/')
      .replace(/\b(?:over)\b/gi, '/')
      .replace(/[^0-9x+\-*/().^\s]/g, '')
      .replace(/\s+/g, ' ').trim();
    if (expression) {
      const answer = this.calculateExpression(expression);
      if (answer !== null) {
        return `MATHEMATICS SOLUTION\n\nExpression: ${expression}\n\nApplying BODMAS: ${expression} = ${answer}\n\nFinal answer: ${answer}`;
      }
    }

    return `🤖 I couldn't understand that mathematics question yet.\n\nTry these formats:\n• Square root of 5 / √5 / sqrt(5)\n• 2^5 / 2**5 / 2 to the power of 5\n• 20% of 500 / 20 percent of 500\n• 2x + 5 = 15 / Solve 3x - 6 = 12\n• (5 + 3) × 4\n• Differentiate x^2 + 3x\n• Integrate 2x + 4`;
  },

    // ============================================
    // DATE AND TIME (Nigeria time, 12-hour format)
    // ============================================

    getCurrentDateTime() {
      const now = new Date();
      const timeZone = "Africa/Lagos";

      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone,
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        hour12: false
      }).formatToParts(now);

      const get = type => (parts.find(p => p.type === type) || {}).value || "";

      const weekday = get("weekday");
      const day = get("day");
      const month = get("month");
      const year = get("year");

      // Build 12-hour time manually: 06:55 AM / 06:55 PM (never 18:55 AM).
      let hour24 = parseInt(get("hour"), 10) % 24;
      const minute = get("minute").padStart(2, "0");
      const period = hour24 >= 12 ? "PM" : "AM";
      let hour12 = hour24 % 12;
      if (hour12 === 0) hour12 = 12;
      const time = `${String(hour12).padStart(2, "0")}:${minute} ${period}`;

      return { weekday, day, month, year, time };
    },

    dateTimeResponse() {
      const d = this.getCurrentDateTime();
      return `📅 Today's date is ${d.day} of ${d.month} ${d.year} (${d.weekday}).\n🕒 The time is ${d.time}.`;
    },

    // Catches: "what is today date", "date bro", "time babe", "chartfox what is the date", etc.
    isDateTimeRequest(message) {
      const text = String(message || "")
        .toLowerCase()
        .replace(/[^a-z\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim();

      if (!text) return false;

      // Clear date/time questions.
      if (/\b(what|wat|wetin|tell me|give me|show me|abeg)\b.*\b(date|time|day)\b/.test(text) &&
          !/\b(first|last|long|next|good|nice|spend|waste|take|takes|every)\s+time\b/.test(text)) {
        return true;
      }

      if (/\b(today s date|todays date|today date|current date|current time|date and time|time and date|date today|time now|date now|what day)\b/.test(text)) {
        return true;
      }

      // Short calls such as "date bro", "please girl time", "babe date", "chartfox date".
      const words = text.split(" ");
      const callNames = /\b(bro|girl|babe|please|pls|chartfox|chartbot|abeg|oga|guy)\b/;
      if (words.length <= 6 && /\b(date|time)\b/.test(text) && callNames.test(text)) {
        return true;
      }

      // Just "date" or "time".
      return words.length <= 2 && /^(date|time)$/.test(text);
    },

    // Detect mathematics requests before sending anything to the AI.
    isMathematicsRequest(message) {
      const text = String(message || "").trim().toLowerCase();

      return (
        /=/.test(text) ||
        /[√%]/.test(text) ||
        /\b(math|mathematics|calculate|calculation|solve|equation|square root|sqrt|percentage|percent|fraction|differentiate|derivative|integrate|integration|integral|power of|squared|cubed|bodmas)\b/.test(text) ||
        /^[\d\s().+\-*/^×÷%x]+$/i.test(text)
      );
    },

    // All quick replies and normal messages should use this same method.
    async getResponse(message) {
      if (typeof message !== "string" || !message.trim()) {
        return this.emptyMessageResponse;
      }

      const original = message.trim();

      // Date and time are answered locally, no AI request needed.
      if (this.isDateTimeRequest(original)) {
        return this.dateTimeResponse();
      }

      // Mathematics remains local and does not consume AI requests.
      if (this.isMathematicsRequest(original)) {
        return this.mathematicsSolver(original);
      }

      return this.askCloudflare(original);
    },

    async getResponseAsync(message) {
      return this.getResponse(message);
    },

    async askCloudflare(message) {
      if (!this.API_URL || this.API_URL.includes("YOUR-WORKER-NAME")) {
        return "⚙️ ChartBot is not connected to its Cloudflare Worker yet. Set the API_URL in chatbot.js to your deployed Worker URL.";
      }

      const controller = typeof AbortController !== "undefined"
        ? new AbortController()
        : null;

      let timeoutId;
      if (controller) {
        timeoutId = setTimeout(() => controller.abort(), this.requestTimeoutMs);
      }

      try {
        const response = await fetch(this.API_URL.replace(/\/$/, "") + "/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message,
            history: this.conversationHistory.slice(-this.maxHistoryMessages)
          }),
          signal: controller ? controller.signal : undefined
        });

        let data;
        try {
          data = await response.json();
        } catch (_) {
          throw new Error("Cloudflare returned an invalid response.");
        }

        if (!response.ok) {
          throw new Error(data.error || `Cloudflare request failed (${response.status}).`);
        }

        const answer = data.reply || data.response || data.result;
        if (typeof answer !== "string" || !answer.trim()) {
          throw new Error("The AI returned an empty response.");
        }

        this.conversationHistory.push(
          { role: "user", content: message },
          { role: "assistant", content: answer }
        );
        this.conversationHistory = this.conversationHistory.slice(-this.maxHistoryMessages);

        return answer.trim();
      } catch (error) {
        if (error && error.name === "AbortError") {
          return "⏳ ChartBot is taking too long to respond. Please try again.";
        }

        console.error("ChartBot Cloudflare AI error:", error);
        return `⚠️ I couldn't reach Cloudflare AI. ${error.message || "Check your internet connection and Worker URL, then try again."}`;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
    },

    // ============================================
    // VOICE: speech output (text-to-speech)
    // Uses the phone/browser voice engine, so it is free.
    // ============================================
    speechToken: 0,
    _utterance: null,

    isSpeechSupported() {
      return typeof window !== "undefined" &&
        "speechSynthesis" in window &&
        typeof SpeechSynthesisUtterance !== "undefined";
    },

    pickVoice() {
      const voices = window.speechSynthesis.getVoices() || [];
      if (!voices.length) return null;
      const wanted = ["en-ng", "en-gb", "en-za", "en-us"];
      for (const lang of wanted) {
        const found = voices.find(v => v.lang && v.lang.replace("_", "-").toLowerCase() === lang);
        if (found) return found;
      }
      return voices.find(v => /^en/i.test(v.lang)) || voices[0];
    },

    // Remove emojis, markdown and symbols so the voice sounds natural.
    cleanForSpeech(text) {
      let t = String(text || "");
      // For maths answers, only read the final answer.
      const finalIndex = t.search(/Final answer:/i);
      if (finalIndex !== -1) t = "The " + t.slice(finalIndex);
      return t
        .replace(/```[\s\S]*?```/g, " (code shown on screen) ")
        .replace(/https?:\/\/\S+/g, " link ")
        .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "")
        .replace(/[*_`#>~|]/g, "")
        .replace(/^\s*[•\-]\s+/gm, "")
        .replace(/\s*\n+\s*/g, ". ")
        .replace(/\.\s*\./g, ".")
        .replace(/\s+/g, " ")
        .trim();
    },

    // Break long answers into small pieces (Chrome stops long speech).
    splitForSpeech(text) {
      const sentences = String(text).match(/[^.!?]+[.!?]*\s*/g) || [];
      const chunks = [];
      let current = "";
      for (const sentence of sentences) {
        if ((current + sentence).length > 180 && current) {
          chunks.push(current.trim());
          current = "";
        }
        current += sentence;
      }
      if (current.trim()) chunks.push(current.trim());
      return chunks;
    },

    speak(text, handlers = {}) {
      const { onStart, onEnd, onError } = handlers;

      if (!this.isSpeechSupported()) {
        if (onError) onError(new Error("Speech output is not supported on this browser."));
        return;
      }

      const synth = window.speechSynthesis;
      synth.cancel();

      const token = ++this.speechToken;
      const chunks = this.splitForSpeech(this.cleanForSpeech(text));

      if (!chunks.length) {
        if (onEnd) onEnd();
        return;
      }

      let index = 0;

      const next = () => {
        if (token !== this.speechToken) return;

        if (index >= chunks.length) {
          this._utterance = null;
          if (onEnd) onEnd();
          return;
        }

        const utterance = new SpeechSynthesisUtterance(chunks[index]);
        const voice = this.pickVoice();
        if (voice) {
          utterance.voice = voice;
          utterance.lang = voice.lang;
        } else {
          utterance.lang = "en-GB";
        }
        utterance.rate = 1;
        utterance.pitch = 1;

        if (index === 0 && onStart) utterance.onstart = () => { if (token === this.speechToken) onStart(); };
        utterance.onend = () => { index++; next(); };
        utterance.onerror = event => {
          if (token !== this.speechToken) return;
          if (event && (event.error === "canceled" || event.error === "interrupted")) return;
          this._utterance = null;
          if (onError) onError(event);
        };

        this._utterance = utterance; // keep a reference so the browser does not drop it
        synth.speak(utterance);
      };

      next();
    },

    stopSpeaking() {
      this.speechToken++;
      this._utterance = null;
      if (this.isSpeechSupported()) window.speechSynthesis.cancel();
    },

    // Start a fresh conversation when the user taps New Chat.
    clearConversation() {
      this.stopSpeaking();
      this.conversationHistory = [];
    },

    // Allows the UI to change the Worker URL without editing this file.
    setApiUrl(url) {
      if (typeof url === "string" && /^https?:\/\//i.test(url)) {
        this.API_URL = url.replace(/\/$/, "");
      }
    }
  };

  return Chatbot;
});
