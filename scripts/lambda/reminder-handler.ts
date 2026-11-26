import { runReminders } from "../../src/lib/reminders/run";
import { getRepository } from "../../src/lib/repository";
import { getNotifier } from "../../src/lib/notify";

export const handler = async () => {
  console.log("MedCloud scheduled reminder run started.");

  const result = await runReminders({
    repo: getRepository(),
    notifier: getNotifier(),
  });

  console.log("MedCloud reminder run completed.", result);

  return {
    statusCode: 200,
    body: JSON.stringify(result),
  };
};