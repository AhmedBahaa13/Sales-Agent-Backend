const test = require("node:test");
const assert = require("node:assert/strict");
const { detectAdSource, normalizeAdInput } = require("../src/services/ads.service");

test("detects supported ad platforms from their domains and subdomains", () => {
    const cases = [
        ["https://www.facebook.com/ad/123", "Facebook"],
        ["https://m.instagram.com/p/abc", "Instagram"],
        ["https://vm.tiktok.com/abc", "TikTok"],
        ["https://youtu.be/abc", "YouTube"],
        ["https://ads.google.com/campaign/1", "Google"],
        ["https://www.snapchat.com/ads", "Snapchat"],
        ["https://uk.linkedin.com/company/example", "LinkedIn"],
        ["https://x.com/example", "X"],
        ["https://www.threads.net/@example", "Threads"]
    ];
    for (const [link, expected] of cases) assert.equal(detectAdSource(link), expected);
});

test("does not misclassify lookalike domains", () => {
    assert.equal(detectAdSource("https://facebook.com.example.org/ad"), "facebook.com.example.org");
});

test("uses the normalized host as the source when the platform is unknown", () => {
    assert.equal(detectAdSource("https://www.example.org/campaign"), "example.org");
});

test("normalizes ad title and link and returns a server-detected source", () => {
    assert.deepEqual(normalizeAdInput({
        title: "  Summer campaign  ",
        link: "https://www.instagram.com/p/example"
    }), {
        title: "Summer campaign",
        link: "https://www.instagram.com/p/example",
        adSource: "Instagram"
    });
});

test("requires a title and only accepts safe HTTP/HTTPS links", () => {
    assert.throws(() => normalizeAdInput({ title: " ", link: "https://facebook.com" }), error => error.status === 400);
    assert.throws(() => normalizeAdInput({ title: "Ad", link: "javascript:alert(1)" }), error => error.status === 400);
    assert.throws(() => normalizeAdInput({ title: "Ad", link: "https://user:pass@example.com" }), error => error.status === 400);
});
