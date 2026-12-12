// lib/db.js
import sql from "msnodesqlv8";

const SERVER = process.env.DB_SERVER || ".";
const DB = process.env.DB_NAME || "WorkDB";
const DRIVERS = [
  "ODBC Driver 18 for SQL Server",
  "ODBC Driver 17 for SQL Server",
  "SQL Server Native Client 11.0",
  "SQL Server",
];

const connStr = (driver, database) =>
  `Driver={${driver}};Server=${SERVER};Database=${database};Trusted_Connection=Yes;` +
  (driver.startsWith("ODBC Driver 18") ? "Encrypt=Yes;TrustServerCertificate=Yes;" : "");

const isDriverMissing = (err) => {
  const blob =
    (err && err.message ? err.message : "") +
    " " +
    (Array.isArray(err) ? err.map((x) => (x && x.message) || "").join(" ") : "") +
    " " +
    (err && err.sqlstate ? err.sqlstate : "");
  return /IM002|IM003|Datasourcenotfound|Drivernotfound|nodriver/i.test(blob);
};

let cachedDriver = null;

function run(database, text, params) {
  return new Promise((resolve, reject) => {
    const candidates = cachedDriver
      ? [cachedDriver, ...DRIVERS.filter((d) => d !== cachedDriver)]
      : DRIVERS;
    const attempt = (i) => {
      if (i >= candidates.length) {
        return reject(
          new Error("هیچ درایور SQL Server/ODBC مناسبی یافت نشد؛ لطفاً «ODBC Driver 17 for SQL Server» را نصب کنید."),
        );
      }
      const driver = candidates[i];
      sql.query(connStr(driver, database), text, params, (err, rows) => {
        if (err) {
          if (isDriverMissing(err)) return attempt(i + 1);
          return reject(err);
        }
        cachedDriver = driver;
        resolve(rows);
      });
    };
    attempt(0);
  });
}

export const query = (text, params = []) => run(DB, text, params);
export const queryMaster = (text, params = []) => run("master", text, params);

// ✅ تراکنش روی یک اتصال واحد (برای convert و هر عملیات چندمرحله‌ای)
export async function runTransaction(fn, database = DB) {
  const driver = cachedDriver || DRIVERS[0];
  const cs = connStr(driver, database);
  return new Promise((resolve, reject) => {
    sql.open(cs, (openErr, conn) => {
      if (openErr) {
        if (isDriverMissing(openErr)) {
          cachedDriver = null;
          return reject(new Error("درایور SQL Server یافت نشد؛ ODBC Driver 17 را نصب کنید."));
        }
        return reject(openErr);
      }
      cachedDriver = driver;
      const tx = (text, params = []) =>
        new Promise((res, rej) => {
          conn.query(text, params, (e, rows) => (e ? rej(e) : res(rows)));
        });
      const rollback = () => new Promise((res) => conn.query("IF XACT_STATE() <> 0 ROLLBACK TRAN", [], () => res()));
      const close = () => new Promise((res) => {
        try {
          conn.close((err) => {
            if (err) console.warn("Transaction connection cleanup failed.");
            res();
          });
        } catch {
          console.warn("Transaction connection cleanup failed.");
          res();
        }
      });
      tx("SET XACT_ABORT ON; BEGIN TRAN")
        .then(() => fn(tx))
        .then((result) => tx("COMMIT TRAN").then(() => result))
        .then(async (result) => {
          await close();
          resolve(result);
        })
        .catch(async (e) => {
          try { await rollback(); } catch {}
          await close();
          reject(e);
        });
    });
  });
}

// Runs fn on ONE open connection without wrapping it in BEGIN/COMMIT.
// Used by the migration runner: migration files manage their own transactions,
// but every batch must still run on the same connection.
export async function runOnConnection(fn) {
  const driver = cachedDriver || DRIVERS[0];
  const cs = connStr(driver, DB);
  return new Promise((resolve, reject) => {
    sql.open(cs, (openErr, conn) => {
      if (openErr) {
        if (isDriverMissing(openErr)) {
          cachedDriver = null;
          return reject(new Error("درایور SQL Server یافت نشد؛ ODBC Driver 17 را نصب کنید."));
        }
        return reject(openErr);
      }
      const tx = (text, params = []) =>
        new Promise((res, rej) => {
          conn.query(text, params, (e, rows) => (e ? rej(e) : res(rows)));
        });
      const close = () => new Promise((res) => {
        try {
          conn.close((err) => {
            if (err) console.warn("Connection cleanup failed.");
            res();
          });
        } catch {
          console.warn("Connection cleanup failed.");
          res();
        }
      });
      Promise.resolve()
        .then(() => fn(tx))
        .then(async (result) => { await close(); resolve(result); })
        .catch(async (err) => { await close(); reject(err); });
    });
  });
}

export default query;