import {execSync} from "child_process";
import {mkdirSync, writeFileSync} from "fs";
import {createInterface} from "readline";
import {join} from "path";

const rl = createInterface({input: process.stdin, output: process.stdout});
const ask = (q: string): Promise<string> =>
    new Promise((res) => rl.question(q, res));

type TimewRecord = {
    id: number;
    start: string;
    end: string;
    tags?: string[];
};

const YMD = /^\d{4}-\d{2}-\d{2}$/;

const parseDate = (str: string) => {
    if (!YMD.test(str)) throw new Error(`Invalid date: ${str}`);
    return str;
}

const formatYMD = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

const getToday = () => {
    return formatYMD(new Date());
}

const getStartOfWeek = () => {
    const d = new Date();
    const day = d.getDay();
    const mondayOffset = (day + 6) % 7;
    d.setDate(d.getDate() - mondayOffset);
    return formatYMD(d);
}

const dayAfter = (ymd: string) => {
    const d = new Date(ymd + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + 1);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

const toHMS = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const toISO = (str: string) => {
    return `${str.slice(0, 4)}-${str.slice(4, 6)}-${str.slice(6, 8)}T${str.slice(9, 11)}:${str.slice(11, 13)}:${str.slice(13, 15)}Z`;
}

const diffSeconds = (start: string, end: string) => {
    return (new Date(toISO(end)).getTime() - new Date(toISO(start)).getTime()) / 1000;
}

const main = async () => {
    let from: string;
    let to: string;

    try {
        const fromRaw = await ask("From date (YYYY-MM-DD) [default: start of week]: ");
        const fromTrimmed = fromRaw.trim();
        from = fromTrimmed === "" ? getStartOfWeek() : parseDate(fromTrimmed);

        const toRaw = await ask("To date   (YYYY-MM-DD) [default: today]: ");
        const toTrimmed = toRaw.trim();
        to = toTrimmed === "" ? getToday() : parseDate(toTrimmed);
    } catch (e) {
        console.error(e instanceof Error ? e.message : String(e));
        process.exit(1);
    } finally {
        rl.close();
    }

    console.log(`\nExporting ${from} to ${to} (inclusive)...`);
    let raw: string;
    try {
        raw = execSync(`timew export from ${from} to ${dayAfter(to)}`).toString();
    } catch (e) {
        console.error("timew export failed:", e instanceof Error ? e.message : String(e));
        process.exit(1);
    }

    const records: TimewRecord[] = JSON.parse(raw);
    if (records.length === 0) {
        console.log("No records found for that date range.");
        process.exit(0);
    }

    const grouped: Record<string, number> = {};
    let totalSeconds = 0;

    for (const r of records) {
        const tag = r.tags?.[0] ?? "untagged";
        const secs = diffSeconds(r.start, r.end);
        grouped[tag] = (grouped[tag] ?? 0) + secs;
        totalSeconds += secs;
    }

    const lines = ["tag,total_time"];
    for (const [tag, secs] of Object.entries(grouped).sort()) {
        lines.push(`${tag},${toHMS(Math.round(secs))}`);
    }
    lines.push(`TOTAL,${toHMS(Math.round(totalSeconds))}`);
    const csv = lines.join("\n") + "\n";

    const baseName = `${from}-to-${to}-extract`;
    const exportsDir = join(process.cwd(), "exports");
    mkdirSync(exportsDir, {recursive: true});
    const csvPath = join(exportsDir, `${baseName}.csv`);
    writeFileSync(csvPath, csv, "utf8");
    console.log(`✓ Saved: ${csvPath}`);

    const backupsDir = join(process.cwd(), "backups");
    mkdirSync(backupsDir, {recursive: true});
    const backupPath = join(backupsDir, `${baseName}.json`);
    writeFileSync(backupPath, raw, "utf8");
    console.log(`✓ Backup: ${backupPath}`);

    console.log(`\nDeleting ${records.length} records from timewarrior...`);
    const ids = records.map((r) => r.id).sort((a, b) => b - a);
    let deleted = 0;
    for (const id of ids) {
        try {
            execSync(`timew delete @${id} :yes`, {stdio: "pipe"});
            deleted++;
        } catch (e) {
            console.warn(`  Warning: could not delete @${id}:`, e instanceof Error ? e.message : String(e));
        }
    }
    console.log(`✓ Deleted ${deleted}/${records.length} records.`);
}

await main()