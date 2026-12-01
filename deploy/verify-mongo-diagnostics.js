/* global Mongo, quit, print, EJSON */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readFileSync } = require("node:fs");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { randomUUID } = require("node:crypto");

const searchComment = "whatmeal-admin-account-search";
const commentFields = ["command.comment", "originatingCommand.comment"];

function verifyDiagnostics() {
  const connection = new Mongo("mongodb://127.0.0.1:27017");
  const admin = connection.getDB("admin");
  const password = readFileSync("/run/secrets/mongo_root_password", "utf8").trimEnd();
  admin.auth("whatmeal_root", password);

  const id = randomUUID().replaceAll("-", "");
  const probe = connection.getDB(`whatmeal_log_probe_${id}`);
  const { was, filter } = probe.getProfilingStatus();
  const application = connection.getDB("whatmeal").getProfilingStatus();
  const clauses = filter?.$and;
  if (was !== 0 || application.was !== 0 || !Array.isArray(clauses)
    || clauses.length !== commentFields.length + 1
    || !clauses.some(clause => clause.millis?.$gt === 100)
    || !commentFields.every(field => clauses.some(clause => clause[field]?.$not?.$eq === searchComment))
    || EJSON.stringify(application.filter) !== EJSON.stringify(filter)) {
    return false;
  }

  // Lower the threshold only for this synthetic namespace. The probe writes no documents.
  probe.setProfilingLevel(0, { filter: { $and: clauses.map(clause =>
    clause.millis?.$gt === 100 ? { millis: { $gte: 0 } } : clause) } });
  const marked = `marked-${id}`;
  const unmarked = `unmarked-${id}`;
  try {
    probe.accounts.find({ marker: marked }).comment(searchComment).toArray();
    probe.accounts.find({ marker: unmarked }).toArray();
    const { log } = admin.runCommand({ getLog: "global" });
    return log.some(line => line.includes('"msg":"Slow query"') && line.includes(`"${unmarked}"`))
      && !log.some(line => line.includes(`"${marked}"`));
  } finally {
    probe.setProfilingLevel(0, { filter });
  }
}

try {
  if (verifyDiagnostics()) {
    print("MongoDB account search diagnostics verified.");
  } else {
    print("MongoDB account search diagnostics did not match the expected filter.");
    quit(1);
  }
} catch {
  print("MongoDB diagnostics verification failed. Check MongoDB health and the deployment root credential.");
  quit(1);
}
