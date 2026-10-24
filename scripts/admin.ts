// Administrator tasks. There is no web UI for these on purpose: only someone who controls the
// server and its data can approve a healthcare professional.
//   npm run admin -- invite-professional <email> <doctor|pharmacist> [days]
import { getRepository } from "../src/lib/repository";
import { hashToken, newSecretToken } from "../src/lib/tokens";

async function main() {
const [command, email, role, days = "7"] = process.argv.slice(2);
if (command !== "invite-professional" || !email || (role !== "doctor" && role !== "pharmacist")) {
  console.error("Usage: npm run admin -- invite-professional <email> <doctor|pharmacist> [days-valid]");
  process.exit(1);
}
const ttlDays = Math.min(Math.max(Number(days) || 7, 1), 30);
const code = `mcp_${newSecretToken()}`;
await getRepository().createProfessionalCode({
  tokenHash: hashToken(code),
  email: email.trim().toLowerCase(),
  role,
  status: "pending",
  expiresAt: new Date(Date.now() + ttlDays * 86_400_000).toISOString(),
  createdAt: new Date().toISOString(),
});
console.log(`\nActivation code for ${email.trim().toLowerCase()} (${role}), valid ${ttlDays} day(s), single use:\n\n  ${code}\n`);
console.log("Give it to them privately. They sign in with that email and open /professional/activate.");
console.log("MedCloud does not verify medical licences: you are vouching for this person.");
}

main().catch((err) => {
  console.error(`Failed: ${(err as Error).message}`);
  process.exit(1);
});
