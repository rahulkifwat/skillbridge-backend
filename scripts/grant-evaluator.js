// Grants the evaluator role to an existing account. Run by an administrator with database access:
//   node scripts/grant-evaluator.js person@example.com
// Evaluators cannot self-register; this is the only way the role is granted.
require("dotenv").config();
const { connectDatabase, disconnectDatabase } = require("../src/config/db");
const { User } = require("../src/models/schemas");

async function main() {
  const email = String(process.argv[2] || "").trim().toLowerCase();
  if (!email.includes("@")) {
    console.error("Usage: node scripts/grant-evaluator.js <email>");
    process.exit(1);
  }
  await connectDatabase();
  const user = await User.findOneAndUpdate({ email }, { $set: { role: "evaluator" } }, { new: true }).lean();
  if (!user) {
    console.error("No account with that email. Ask the person to register first.");
    process.exitCode = 1;
  } else {
    console.log(`Evaluator role granted to account ${user._id}.`);
  }
  await disconnectDatabase();
}

main().catch(async (error) => {
  console.error(error.message);
  await disconnectDatabase().catch(() => {});
  process.exit(1);
});
