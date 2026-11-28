const AD_SOURCE_DOMAINS = [
    ["Facebook", ["facebook.com", "fb.com", "fb.watch", "fb.me"]],
    ["Instagram", ["instagram.com"]],
    ["TikTok", ["tiktok.com"]],
    ["YouTube", ["youtube.com", "youtu.be"]],
    ["Google", ["google.com", "googleadservices.com", "doubleclick.net"]],
    ["Snapchat", ["snapchat.com"]],
    ["LinkedIn", ["linkedin.com"]],
    ["X", ["x.com", "twitter.com"]],
    ["Threads", ["threads.net"]],
    ["Pinterest", ["pinterest.com"]],
    ["Reddit", ["reddit.com"]],
    ["Telegram", ["telegram.org", "t.me"]],
    ["WhatsApp", ["whatsapp.com", "wa.me"]],
    ["Twitch", ["twitch.tv"]]
];

function domainMatches(hostname, domain) {
    return hostname === domain || hostname.endsWith("." + domain);
}

function detectAdSource(value) {
    let parsed;
    try {
        parsed = new URL(String(value || "").trim());
    } catch (_) {
        return "Other";
    }
    const hostname = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (!hostname) return "Other";

    for (const [source, domains] of AD_SOURCE_DOMAINS) {
        if (domains.some(domain => domainMatches(hostname, domain))) return source;
    }

    return hostname;
}

function normalizeAdInput(input) {
    const title = typeof input.title === "string" ? input.title.trim() : "";
    const rawLink = typeof input.link === "string" ? input.link.trim() : "";

    if (!title) {
        const error = new Error("Ad title is required");
        error.status = 400;
        throw error;
    }
    if (title.length > 180) {
        const error = new Error("Ad title must be 180 characters or fewer");
        error.status = 400;
        throw error;
    }
    if (!rawLink || rawLink.length > 2048) {
        const error = new Error("A valid ad link is required");
        error.status = 400;
        throw error;
    }

    let parsed;
    try {
        parsed = new URL(rawLink);
    } catch (_) {
        const error = new Error("Ad link must be a valid HTTP or HTTPS URL");
        error.status = 400;
        throw error;
    }
    if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) {
        const error = new Error("Ad link must be a valid HTTP or HTTPS URL");
        error.status = 400;
        throw error;
    }

    const link = parsed.toString();
    return { title, link, adSource: detectAdSource(link) };
}

module.exports = { AD_SOURCE_DOMAINS, detectAdSource, normalizeAdInput };
