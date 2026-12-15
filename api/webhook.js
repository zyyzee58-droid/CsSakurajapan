const {neon}=require("@neondatabase/serverless");
const sql=()=>neon(process.env.DATABASE_URL);
const token=()=>process.env.SUPPORT_BOT_TOKEN;
const admin=()=>String(process.env.SUPPORT_ADMIN_TELEGRAM_ID||"");
async function tg(method,body){const r=await fetch(`https://api.telegram.org/bot${token()}/${method}`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});return r.json();}
async function init(db){
 await db`CREATE TABLE IF NOT EXISTS support_tickets(id BIGSERIAL PRIMARY KEY,public_id TEXT UNIQUE NOT NULL,telegram_id BIGINT NOT NULL,username TEXT,first_name TEXT,category TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'Menunggu',created_at TIMESTAMPTZ DEFAULT NOW(),updated_at TIMESTAMPTZ DEFAULT NOW())`;
 await db`CREATE TABLE IF NOT EXISTS support_sessions(telegram_id BIGINT PRIMARY KEY,category TEXT NOT NULL,created_at TIMESTAMPTZ DEFAULT NOW())`;
 await db`ALTER TABLE support_sessions ADD COLUMN IF NOT EXISTS category TEXT`;
 await db`ALTER TABLE support_sessions ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()`;
 await db`CREATE TABLE IF NOT EXISTS support_messages(id BIGSERIAL PRIMARY KEY,ticket_id BIGINT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,sender TEXT NOT NULL,text_content TEXT,source_chat_id BIGINT,source_message_id BIGINT,admin_notice_message_id BIGINT,created_at TIMESTAMPTZ DEFAULT NOW())`;
}
const menu={inline_keyboard:[[{text:"🧾 Masalah bot/aplikasi",callback_data:"cat:Masalah bot/aplikasi"}],[{text:"💳 Pembayaran",callback_data:"cat:Pembayaran"}],[{text:"🛠️ Kendala penggunaan fitur",callback_data:"cat:Kendala penggunaan fitur"}],[{text:"💬 Pertanyaan umum",callback_data:"cat:Pertanyaan umum"}],[{text:"💡 Saran dan masukan",callback_data:"cat:Saran dan masukan"}],[{text:"📋 Cek status tiket",callback_data:"status"}]]};
const send=(id,text,extra={})=>tg("sendMessage",{chat_id:id,text,...extra});
async function handle(db,u){
 const c=u.callback_query,m=u.message;
 if(c){
  const uid=String(c.from.id),chat=c.message.chat.id,d=c.data||"";
  await tg("answerCallbackQuery",{callback_query_id:c.id});
  if(d.startsWith("cat:")){
   await db`INSERT INTO support_sessions(telegram_id,category) VALUES(${c.from.id},${d.slice(4)}) ON CONFLICT(telegram_id) DO UPDATE SET category=EXCLUDED.category,created_at=NOW()`;
   return send(chat,"Silakan jelaskan masalah Anda. Anda boleh mengirim teks, foto, atau dokumen.");
  }
  if(d==="status"){
   const rows=await db`SELECT public_id,category,status FROM support_tickets WHERE telegram_id=${c.from.id} ORDER BY created_at DESC LIMIT 5`;
   return send(chat,rows.length?rows.map(x=>`${x.public_id} — ${x.category}\nStatus: ${x.status}`).join("\n\n"):"Anda belum memiliki tiket bantuan.");
  }
  if(d.startsWith("set:")&&uid===admin()){
   const [,pid,status]=d.split(":");
   const rows=await db`UPDATE support_tickets SET status=${status},updated_at=NOW() WHERE public_id=${pid} RETURNING telegram_id`;
   if(rows.length)await send(rows[0].telegram_id,`Pembaruan tiket ${pid}: status ${status}.`);
   return send(chat,rows.length?`Status ${pid} diubah menjadi ${status}.`:"Tiket tidak ditemukan.");
  }
  return;
 }
 if(!m)return;
 const uid=String(m.from.id),chat=m.chat.id,body=m.text||m.caption||"[Lampiran]";
 if(uid===admin()&&m.reply_to_message){
  const rows=await db`SELECT t.id,t.public_id,t.telegram_id FROM support_messages sm JOIN support_tickets t ON t.id=sm.ticket_id WHERE sm.admin_notice_message_id=${m.reply_to_message.message_id} ORDER BY sm.id DESC LIMIT 1`;
  if(!rows.length)return send(chat,"Balas langsung pesan notifikasi tiket untuk mengirim jawaban.");
  const t=rows[0];
  if(m.text)await send(t.telegram_id,`💬 Balasan admin untuk tiket ${t.public_id}:\n\n${body}`);
  else await tg("copyMessage",{chat_id:t.telegram_id,from_chat_id:chat,message_id:m.message_id});
  await db`INSERT INTO support_messages(ticket_id,sender,text_content,source_chat_id,source_message_id) VALUES(${t.id},'admin',${body},${chat},${m.message_id})`;
  await db`UPDATE support_tickets SET status='Diproses',updated_at=NOW() WHERE id=${t.id}`;
  return send(chat,`Balasan untuk ${t.public_id} telah dikirim.`);
 }
 if(m.text==="/start")return send(chat,"Selamat datang di Pusat Bantuan SakuraJapanBot.\nPilih kategori bantuan:",{reply_markup:menu});
 if(m.text==="/help")return send(chat,"Ketik /start untuk membuat laporan dan /status untuk melihat tiket.");
 if(m.text==="/status"){
  const rows=await db`SELECT public_id,category,status FROM support_tickets WHERE telegram_id=${m.from.id} ORDER BY created_at DESC LIMIT 5`;
  return send(chat,rows.length?rows.map(x=>`${x.public_id} — ${x.category}: ${x.status}`).join("\n"):"Anda belum memiliki tiket.");
 }
 const sessions=await db`SELECT category FROM support_sessions WHERE telegram_id=${m.from.id}`;
 if(!sessions.length)return send(chat,"Ketik /start lalu pilih kategori bantuan.");
 const category=sessions[0].category;
 const made=await db`INSERT INTO support_tickets(public_id,telegram_id,username,first_name,category) VALUES('SJ-'||UPPER(SUBSTRING(MD5(RANDOM()::TEXT||NOW()::TEXT) FROM 1 FOR 8)),${m.from.id},${m.from.username||null},${m.from.first_name||null},${category}) RETURNING id,public_id`;
 const t=made[0];await db`DELETE FROM support_sessions WHERE telegram_id=${m.from.id}`;
 const notice=await send(admin(),`📩 LAPORAN BARU\nTiket: ${t.public_id}\nKategori: ${category}\nNama: ${m.from.first_name||"-"}\nUsername: @${m.from.username||"-"}\nTelegram ID: ${uid}\n\nBalas pesan ini untuk menjawab pengguna.`,{reply_markup:{inline_keyboard:[[{text:"🔄 Diproses",callback_data:`set:${t.public_id}:Diproses`},{text:"✅ Selesai",callback_data:`set:${t.public_id}:Selesai`}]]}});
 await db`INSERT INTO support_messages(ticket_id,sender,text_content,source_chat_id,source_message_id,admin_notice_message_id) VALUES(${t.id},'user',${body},${chat},${m.message_id},${notice.result?.message_id||null})`;
 if(!m.text)await tg("copyMessage",{chat_id:admin(),from_chat_id:chat,message_id:m.message_id});
 return send(chat,`✅ Laporan diterima.\nNomor tiket: ${t.public_id}\nStatus: Menunggu\n\nSimpan nomor tiket. Admin akan membalas melalui bot ini.`);
}
module.exports=async(req,res)=>{
 if(req.method!=="POST")return res.status(405).send("Method Not Allowed");
 if(!token()||!admin()||!process.env.DATABASE_URL)return res.status(500).send("Missing environment variables");
 if(process.env.SUPPORT_WEBHOOK_SECRET&&req.headers["x-telegram-bot-api-secret-token"]!==process.env.SUPPORT_WEBHOOK_SECRET)return res.status(401).send("Unauthorized");
 try{const db=sql();await init(db);await handle(db,req.body||{});return res.status(200).json({ok:true});}
 catch(e){console.error(e);return res.status(200).json({ok:false});}
};