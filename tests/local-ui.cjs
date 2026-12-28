const path = require("node:path");

// Give persistence tests the same origin across app boots. Playwright
// serves the local UI and blocks real network requests from the test.
module.exports = async function localUI(context) {
  const origin = "https://fadewire.test";
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin !== origin ||
      !/^\/[a-z-]+\.(html|css|js)$/.test(url.pathname)
    )
      return route.abort();
    return route.fulfill({ path: path.resolve("ui", url.pathname.slice(1)) });
  });
  return origin + "/index.html";
};
