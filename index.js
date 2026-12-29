require("dotenv").config();

// node-telegram-bot-api 1.x: TelegramBot shunday olinadi
const { TelegramBot } = require("node-telegram-bot-api");
const fs = require("fs");
const path = require("path");

const TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = String(process.env.ADMIN_ID || "").trim();

if (!TelegramBot) {
    console.error("Kutubxona versiyasi noto'g'ri. Terminalda yozing: npm install node-telegram-bot-api@1.2.0");
    process.exit(1);
}

if (!TOKEN || !ADMIN_ID) {
    throw new Error("BOT_TOKEN yoki ADMIN_ID .env faylida yo'q!");
}

// ---------- Ma'lumotlar ----------
const MOVIES_FILE = path.join(__dirname, "movies.json");
const USERS_FILE = path.join(__dirname, "users.json");

function load(file) {
    if (!fs.existsSync(file)) return [];
    const text = fs.readFileSync(file, "utf8").trim();
    return text ? JSON.parse(text) : [];
}

function save(file, data) {
    fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
}

let movies = load(MOVIES_FILE);
let users = load(USERS_FILE);
const states = new Map(); // admin hozir qaysi qadamda
const choices = new Map(); // foydalanuvchi tanlagan bo'lim

const bot = new TelegramBot(TOKEN, { polling: true });

// ---------- Bo'limlar ----------
const CATEGORIES = {
    kino: "🎬 Kino",
    anime: "🍥 Anime",
    musiqa: "🎵 Musiqa",
    kitob: "📚 Kitob",
    drama: "🎭 Drama",
    kurs: "🎓 Kurslar"
};
const PAGE_SIZE = 8;
const categoryOf = (m) => m.category || "kino"; // eski yozuvlar kino hisoblanadi
// Qidiruvda katta-kichik harf va tutuq belgisi farqi hisobga olinmaydi
const normalize = (t) => String(t || "").toLowerCase().replace(/['’‘ʻʼ`]/g, "").trim();

const mainMenu = {
    keyboard: [["🎬 Kino", "🍥 Anime"], ["🎵 Musiqa", "📚 Kitob"], ["🎭 Drama", "🎓 Kurslar"]],
    resize_keyboard: true
};

const categoryButtons = {
    reply_markup: {
        inline_keyboard: Object.entries(CATEGORIES).map(([key, title]) => [
            { text: title, callback_data: `new:${key}` }
        ])
    }
};

// Bo'limdagi materiallar, sahifalab
function categoryPage(key, page) {
    const items = movies.filter((m) => categoryOf(m) === key);
    const rows = items
        .slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
        .map((m) => [{ text: `${m.code}. ${m.name}`, callback_data: `get:${m.code}` }]);
    const nav = [];
    if (page > 0) nav.push({ text: "⬅️", callback_data: `cat:${key}:${page - 1}` });
    if ((page + 1) * PAGE_SIZE < items.length) nav.push({ text: "➡️", callback_data: `cat:${key}:${page + 1}` });
    if (nav.length) rows.push(nav);
    const text = items.length ? `${CATEGORIES[key]} bo'limi:` : `${CATEGORIES[key]} bo'limi hozircha bo'sh.`;
    return { text, markup: { inline_keyboard: rows } };
}

async function sendItem(chatId, item) {
    const options = { caption: `${item.name}\n🔢 Kod: ${item.code}` };
    const methods = { video: "sendVideo", audio: "sendAudio", photo: "sendPhoto", document: "sendDocument" };
    await bot[methods[item.type] || "sendVideo"](chatId, item.fileId, options);
}

// ---------- Klaviaturalar ----------
const adminMenu = {
    reply_markup: {
        inline_keyboard: [
            [{ text: "➕ Material qo'shish", callback_data: "add" },
             { text: "🗑 Material o'chirish", callback_data: "delete" }],
            [{ text: "📋 Ro'yxat", callback_data: "list" },
             { text: "📊 Statistika", callback_data: "stats" }],
            [{ text: "📢 Xabar yuborish", callback_data: "broadcast" }]
        ]
    }
};

const isAdmin = (id) => String(id) === ADMIN_ID;
const findMovie = (code) => movies.find((m) => String(m.code) === code);

// ---------- Xabarlar ----------
bot.on("message", async (msg) => {
    try {
        if (msg.chat.type !== "private") return;

        const chatId = msg.chat.id;
        const text = (msg.text || "").trim();

        if (!users.includes(chatId)) {
            users.push(chatId);
            save(USERS_FILE, users);
        }

        if (text === "/start") {
            states.delete(chatId);
            choices.delete(chatId);
            if (isAdmin(chatId)) {
                // Admin oynasi (bo'lim tugmalari sinab ko'rish uchun pastda turadi)
                await bot.sendMessage(chatId, "👑 Salom, admin!", { reply_markup: mainMenu });
                return await bot.sendMessage(chatId, "⚙️ Admin panel", adminMenu);
            }
            return await bot.sendMessage(chatId, "MEDIAHUB botiga xush kelibsiz!\nNima qidiryapsiz? Bo'limni tanlang 👇",
                { reply_markup: mainMenu });
        }

        if (text === "/admin") {
            if (!isAdmin(chatId)) return await bot.sendMessage(chatId, "⛔ Siz admin emassiz.");
            states.delete(chatId);
            return await bot.sendMessage(chatId, "⚙️ Admin panel", adminMenu);
        }

        if (text === "/cancel") {
            states.delete(chatId);
            return await bot.sendMessage(chatId, "Bekor qilindi.");
        }

        const state = states.get(chatId);
        if (state && isAdmin(chatId)) return await adminStep(msg, state);

        if (!text) return;

        const category = Object.keys(CATEGORIES).find((k) => CATEGORIES[k] === text);
        if (category) {
            choices.set(chatId, category);
            return await bot.sendMessage(chatId, `${CATEGORIES[category]}: nomini yozing ✍️`, {
                reply_markup: { inline_keyboard: [[{ text: "📋 Hammasini ko'rish", callback_data: `cat:${category}:0` }]] }
            });
        }

        const byCode = findMovie(text);
        if (byCode) return await sendItem(chatId, byCode);

        const chosen = choices.get(chatId);
        if (!chosen) return await bot.sendMessage(chatId, "Avval bo'limni tanlang 👇", { reply_markup: mainMenu });

        const query = normalize(text);
        const found = movies.filter((m) => categoryOf(m) === chosen && normalize(m.name).includes(query));
        if (!found.length) {
            return await bot.sendMessage(chatId, "😔 Bunday nom topilmadi. Boshqacha yozib ko'ring.");
        }
        if (found.length === 1) return await sendItem(chatId, found[0]);
        await bot.sendMessage(chatId, "Qaysi biri?", {
            reply_markup: {
                inline_keyboard: found.slice(0, 20).map((m) => [{ text: m.name, callback_data: `get:${m.code}` }])
            }
        });
    } catch (err) {
        console.error("Xato:", err.message);
    }
});

// ---------- Admin qadamlari ----------
async function adminStep(msg, state) {
    const chatId = msg.chat.id;
    const text = (msg.text || "").trim();

    if (state.step === "file") {
        const found = [
            ["video", msg.video],
            ["audio", msg.audio],
            ["document", msg.document],
            ["photo", msg.photo && msg.photo[msg.photo.length - 1]]
        ].find(([, file]) => file);
        if (!found) return bot.sendMessage(chatId, "Video, audio, rasm yoki fayl yuboring. Bekor qilish: /cancel");
        states.set(chatId, { ...state, step: "name", type: found[0], fileId: found[1].file_id });
        return bot.sendMessage(chatId, "Nomini yozing:");
    }

    if (state.step === "name") {
        if (!text) return bot.sendMessage(chatId, "Nomini matn qilib yozing:");
        states.set(chatId, { ...state, step: "code", name: text });
        return bot.sendMessage(chatId, "Kodini yozing (masalan: 101):");
    }

    if (state.step === "code") {
        if (!/^\d+$/.test(text)) return bot.sendMessage(chatId, "Kod faqat raqam bo'lsin:");
        if (findMovie(text)) return bot.sendMessage(chatId, "Bu kod band. Boshqa kod yozing:");
        movies.push({ code: text, name: state.name, category: state.category, fileId: state.fileId, type: state.type });
        save(MOVIES_FILE, movies);
        states.delete(chatId);
        return bot.sendMessage(chatId, `✅ Qo'shildi: ${state.name} (kod: ${text})`, adminMenu);
    }

    if (state.step === "delete") {
        if (!findMovie(text)) return bot.sendMessage(chatId, "Topilmadi. Kodni qayta yozing yoki /cancel");
        movies = movies.filter((m) => String(m.code) !== text);
        save(MOVIES_FILE, movies);
        states.delete(chatId);
        return bot.sendMessage(chatId, "✅ O'chirildi.", adminMenu);
    }

    if (state.step === "broadcast") {
        states.delete(chatId);
        let sent = 0;
        for (const userId of users) {
            try {
                await bot.copyMessage(userId, chatId, msg.message_id);
                sent++;
            } catch (e) {
                // foydalanuvchi botni bloklagan bo'lishi mumkin
            }
            await new Promise((r) => setTimeout(r, 50)); // Telegram limiti uchun
        }
        return bot.sendMessage(chatId, `📢 ${sent}/${users.length} kishiga yuborildi.`, adminMenu);
    }
}

// ---------- Tugmalar ----------
bot.on("callback_query", async (query) => {
    try {
        await bot.answerCallbackQuery(query.id);
        const chatId = query.message.chat.id;
        const [action, value, pageNumber] = query.data.split(":");

        // Hamma foydalanuvchilar uchun tugmalar
        if (action === "cat") {
            const page = categoryPage(value, Number(pageNumber));
            return await bot.editMessageText(page.text, {
                chat_id: chatId,
                message_id: query.message.message_id,
                reply_markup: page.markup
            });
        }
        if (action === "get") {
            const item = findMovie(value);
            if (item) return await sendItem(chatId, item);
            return await bot.sendMessage(chatId, "❌ Bu material o'chirilgan.");
        }

        // Faqat admin uchun
        if (!isAdmin(query.from.id)) return;

        if (query.data === "add") {
            await bot.sendMessage(chatId, "Qaysi bo'limga qo'shamiz?", categoryButtons);
        } else if (action === "new") {
            states.set(chatId, { step: "file", category: value });
            await bot.sendMessage(chatId, "Faylni yuboring (video, audio, kitob yoki rasm). Bekor qilish: /cancel");
        } else if (query.data === "delete") {
            states.set(chatId, { step: "delete" });
            await bot.sendMessage(chatId, "O'chiriladigan material kodini yozing:");
        } else if (query.data === "list") {
            const list = movies.map((m) => `${m.code} — ${m.name} (${CATEGORIES[categoryOf(m)]})`).join("\n") || "Hozircha bo'sh.";
            // Telegram xabari 4096 belgidan oshmasligi kerak
            for (let i = 0; i < list.length; i += 4000) {
                await bot.sendMessage(chatId, list.slice(i, i + 4000));
            }
        } else if (query.data === "stats") {
            await bot.sendMessage(chatId, `📊 Foydalanuvchilar: ${users.length}\n📁 Materiallar: ${movies.length}`);
        } else if (query.data === "broadcast") {
            states.set(chatId, { step: "broadcast" });
            await bot.sendMessage(chatId, "Hammaga yuboriladigan xabarni yozing. Bekor qilish: /cancel");
        }
    } catch (err) {
        console.error("Xato:", err.message);
    }
});

bot.on("polling_error", (err) => console.error("Polling xatosi:", err.message));

console.log("✅ Bot ishga tushdi");
