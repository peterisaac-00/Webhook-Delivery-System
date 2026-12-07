const fs = require("fs");

const path = "tests/http/deliveries.test.ts";
const source = fs.readFileSync(path, "utf8");
const marker = 'describe("POST /api/v1/deliveries/:id/retry", () => {';
const first = source.indexOf(marker);
const second = source.indexOf(marker, first + 1);

if (first < 0 || second < 0) {
  throw new Error("Could not find both retry describe blocks");
}

fs.writeFileSync(path, source.slice(0, first) + source.slice(second));
console.log(`Removed ${second - first} characters`);
