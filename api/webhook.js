const { neon } = require("@neondatabase/serverless");

const sql = () => neon(process.env.DATABASE_URL);
const token = () => process.env.SUPPORT_BOT_TOKEN;
const admin = () => String(process.env.SUPPORT_ADMIN_TELEGRAM_ID || "");

async function tg(method, body) {
  const response = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  return response.json();
}

async function send(chatId, text, extra = {}) {
  return tg("sendMessage", { chat_id: chatId, text, ...extra });
}

async function init(db) {
  await db`CREATE TABLE IF NOT EXISTS support_tickets (
    id BIGSERIAL PRIMARY KEY,
    public_id TEXT UNIQUE NOT NULL,
    telegram_id BIGINT NOT NULL,
    username TEXT,
    first_name TEXT,
    category TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Menunggu',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
  )`;
  await db`CREATE TABLE IF NOT EXISTS support_sessions (
    telegram_id BIGINT PRIMARY KEY,
    category TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`;
  await db`ALTER TABLE support_sessions ADD COLUMN IF NOT EXISTS category TEXT`;
  await db`ALTER TABLE support_sessions ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()`;
  await db`CREATE TABLE IF NOT EXISTS support_messages (
    id BIGSERIAL PRIMARY KEY,
    ticket_id BIGINT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    sender TEXT NOT NULL,
    text_content TEXT,
    source_chat_id BIGINT,
    source_message_id BIGINT,
    admin_notice_message_id BIGINT,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`;
  // Upgrade older support_messages tables in place. Existing rows are preserved.
  await db`ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS id BIGSERIAL`;
  await db`ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS ticket_id BIGINT`;
  await db`ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS sender TEXT`;
  await db`ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS text_content TEXT`;
  await db`ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS source_chat_id BIGINT`;
  await db`ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS source_message_id BIGINT`;
  await db`ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS admin_notice_message_id BIGINT`;
  await db`ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()`;
  // Legacy schema compatibility: admin_message_id is the existing primary key,
  // and user_telegram_id used to reference the app's users table. Keep the legacy
  // columns populated for every insert, but remove the users-table dependency so
  // support tickets also work for people without an app account.
  await db`ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS admin_message_id BIGINT`;
  await db`ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS user_telegram_id BIGINT`;
  await db`ALTER TABLE support_messages DROP CONSTRAINT IF EXISTS support_messages_user_telegram_id_fkey`;
}

const menu = {
  inline_keyboard: [
    [{ text: "🧾 Masalah bot/aplikasi", callback_data: "cat:Masalah bot/aplikasi" }],
    [{ text: "💳 Pembayaran", callback_data: "cat:Pembayaran" }],
    [{ text: "🛠️ Kendala penggunaan fitur", callback_data: "cat:Kendala penggunaan fitur" }],
    [{ text: "💬 Pertanyaan umum", callback_data: "cat:Pertanyaan umum" }],
    [{ text: "💡 Saran dan masukan", callback_data: "cat:Saran dan masukan" }],
    [{ text: "📋 Cek status tiket", callback_data: "status" }]
  ]
};

function hasAttachment(message) {
  return Boolean(message.photo || message.video || message.document || message.audio ||
    message.voice || message.video_note || message.animation);
}

async function handle(db, update) {
  const callback = update.callback_query;
  const message = update.message;

  if (callback) {
    const userId = String(callback.from.id);
    const chatId = callback.message.chat.id;
    const data = callback.data || "";
    await tg("answerCallbackQuery", { callback_query_id: callback.id });

    if (data.startsWith("cat:")) {
      const category = data.slice(4);
      await db`
        INSERT INTO support_sessions (telegram_id, category, created_at)
        VALUES (${callback.from.id}, ${category}, NOW())
        ON CONFLICT (telegram_id)
        DO UPDATE SET category = EXCLUDED.category, created_at = NOW()
      `;
      return send(chatId, "Silakan jelaskan masalah Anda. Anda boleh mengirim teks, foto, video, atau dokumen.");
    }

    if (data === "status") {
      const rows = await db`
        SELECT public_id, category, status
        FROM support_tickets
        WHERE telegram_id = ${callback.from.id}
        ORDER BY created_at DESC LIMIT 5
      `;
      return send(chatId, rows.length
        ? rows.map(row => `${row.public_id} — ${row.category}\nStatus: ${row.status}`).join("\n\n")
        : "Anda belum memiliki tiket bantuan.");
    }

    if (data.startsWith("set:") && userId === admin()) {
      const parts = data.split(":");
      const publicId = parts[1];
      const status = parts[2];
      const rows = await db`
        UPDATE support_tickets
        SET status = ${status}, updated_at = NOW()
        WHERE public_id = ${publicId}
        RETURNING telegram_id
      `;
      if (rows.length) {
        await send(rows[0].telegram_id, `Pembaruan tiket ${publicId}: status ${status}.`);
      }
      return send(chatId, rows.length
        ? `Status ${publicId} diubah menjadi ${status}.`
        : "Tiket tidak ditemukan.");
    }
    return;
  }

  if (!message) return;

  const userId = String(message.from.id);
  const chatId = message.chat.id;
  const body = message.text || message.caption || (hasAttachment(message) ? "[Lampiran]" : "");

  // Admin replies to either the ticket summary or the copied original attachment.
  if (userId === admin() && message.reply_to_message) {
    const mapped = await db`
      SELECT t.id, t.public_id, t.telegram_id
      FROM support_messages sm
      JOIN support_tickets t ON t.id = sm.ticket_id
      WHERE sm.admin_notice_message_id = ${message.reply_to_message.message_id}
         OR sm.admin_message_id = ${message.reply_to_message.message_id}
      ORDER BY sm.id DESC LIMIT 1
    `;
    if (!mapped.length) {
      return send(chatId, "Balas langsung pesan laporan atau lampiran laporan untuk mengirim jawaban.");
    }

    const ticket = mapped[0];
    let delivery;
    if (message.text) {
      delivery = await send(
        ticket.telegram_id,
        `💬 Balasan admin untuk tiket ${ticket.public_id}:\n\n${message.text}`
      );
    } else {
      delivery = await tg("copyMessage", {
        chat_id: ticket.telegram_id,
        from_chat_id: chatId,
        message_id: message.message_id
      });
    }

    if (!delivery || !delivery.ok) {
      return send(chatId, `Gagal mengirim balasan untuk ${ticket.public_id}. Pastikan pengguna sudah membuka bot dan coba lagi.`);
    }

    await db`
      INSERT INTO support_messages
        (admin_message_id, user_telegram_id, ticket_id, sender, text_content, source_chat_id, source_message_id)
      VALUES
        (${message.message_id}, ${ticket.telegram_id}, ${ticket.id}, 'admin', ${body}, ${chatId}, ${message.message_id})
    `;
    await db`
      UPDATE support_tickets SET status = 'Diproses', updated_at = NOW()
      WHERE id = ${ticket.id}
    `;
    return send(chatId, `Balasan untuk ${ticket.public_id} berhasil dikirim.`);
  }

  if (message.text === "/start") {
    return send(chatId, "Selamat datang di Pusat Bantuan SakuraJapanBot.\nPilih kategori bantuan:", { reply_markup: menu });
  }
  if (message.text === "/help") {
    return send(chatId, "Ketik /start untuk membuat laporan dan /status untuk melihat tiket.");
  }
  if (message.text === "/status") {
    const rows = await db`
      SELECT public_id, category, status
      FROM support_tickets
      WHERE telegram_id = ${message.from.id}
      ORDER BY created_at DESC LIMIT 5
    `;
    return send(chatId, rows.length
      ? rows.map(row => `${row.public_id} — ${row.category}: ${row.status}`).join("\n")
      : "Anda belum memiliki tiket.");
  }

  const sessions = await db`
    SELECT category FROM support_sessions WHERE telegram_id = ${message.from.id}
  `;
  if (!sessions.length) {
    return send(chatId, "Ketik /start lalu pilih kategori bantuan.");
  }

  const category = sessions[0].category || "Pertanyaan umum";
  const created = await db`
    INSERT INTO support_tickets
      (public_id, telegram_id, username, first_name, category)
    VALUES (
      'SJ-' || UPPER(SUBSTRING(MD5(RANDOM()::TEXT || NOW()::TEXT) FROM 1 FOR 8)),
      ${message.from.id},
      ${message.from.username || null},
      ${message.from.first_name || null},
      ${category}
    )
    RETURNING id, public_id
  `;
  const ticket = created[0];

  await db`DELETE FROM support_sessions WHERE telegram_id = ${message.from.id}`;

  // Put the actual complaint text/caption in the admin notification.
  const summary = [
    "📩 LAPORAN BARU",
    `Tiket: ${ticket.public_id}`,
    `Kategori: ${category}`,
    `Nama: ${message.from.first_name || "-"}`,
    `Username: ${message.from.username ? "@" + message.from.username : "-"}`,
    `Telegram ID: ${userId}`,
    "",
    "📝 ISI LAPORAN:",
    body || "[Tidak ada teks, lihat lampiran di bawah]",
    "",
    "Balas pesan ini atau lampiran laporan untuk menjawab pengguna."
  ].join("\n");

  const notice = await send(admin(), summary, {
    reply_markup: {
      inline_keyboard: [[
        { text: "🔄 Diproses", callback_data: `set:${ticket.public_id}:Diproses` },
        { text: "✅ Selesai", callback_data: `set:${ticket.public_id}:Selesai` }
      ]]
    }
  });

  if (!notice || !notice.ok) {
    console.error("Failed to notify support admin:", notice);
    await send(chatId, "Laporan belum dapat diteruskan ke admin. Silakan coba beberapa saat lagi.");
    return;
  }

  // Store the summary message ID so an admin can reply to it.
  await db`
    INSERT INTO support_messages
      (admin_message_id, user_telegram_id, ticket_id, sender, text_content, source_chat_id, source_message_id, admin_notice_message_id)
    VALUES
      (${notice.result.message_id}, ${message.from.id}, ${ticket.id}, 'user', ${body}, ${chatId}, ${message.message_id}, ${notice.result.message_id})
  `;

  // Copy the original media into admin chat and map its message ID too,
  // so replying directly to the attachment also reaches the right ticket.
  if (hasAttachment(message)) {
    const copied = await tg("copyMessage", {
      chat_id: admin(),
      from_chat_id: chatId,
      message_id: message.message_id
    });
    if (copied && copied.ok && copied.result && copied.result.message_id) {
      await db`
        INSERT INTO support_messages
          (admin_message_id, user_telegram_id, ticket_id, sender, text_content, source_chat_id, source_message_id, admin_notice_message_id)
        VALUES
          (${copied.result.message_id}, ${message.from.id}, ${ticket.id}, 'user_attachment', ${body}, ${chatId}, ${message.message_id}, ${copied.result.message_id})
      `;
    } else {
      console.error("Failed to copy user attachment to admin:", copied);
    }
  }

  return send(chatId,
    `✅ Laporan diterima.\nNomor tiket: ${ticket.public_id}\nStatus: Menunggu\n\nSimpan nomor tiket. Admin akan membalas melalui bot ini.`
  );
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).send("Method Not Allowed");
  if (!token() || !admin() || !process.env.DATABASE_URL) {
    return res.status(500).send("Missing environment variables");
  }
  if (
    process.env.SUPPORT_WEBHOOK_SECRET &&
    req.headers["x-telegram-bot-api-secret-token"] !== process.env.SUPPORT_WEBHOOK_SECRET
  ) {
    return res.status(401).send("Unauthorized");
  }

  try {
    const db = sql();
    await init(db);
    await handle(db, req.body || {});
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error(error);
    return res.status(200).json({ ok: false });
  }
};
