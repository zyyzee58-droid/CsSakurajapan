module.exports=async(req,res)=>{
 if(req.method!=="GET")return res.status(405).send("Method Not Allowed");
 const {SUPPORT_BOT_TOKEN,SUPPORT_WEBHOOK_SECRET,SETUP_SECRET,APP_URL}=process.env;
 if(!SETUP_SECRET||req.query.secret!==SETUP_SECRET)return res.status(403).send("Forbidden");
 if(!SUPPORT_BOT_TOKEN||!APP_URL)return res.status(500).send("Missing environment variables");
 const body={url:APP_URL.replace(/\\/$/,"")+"/api/webhook",allowed_updates:["message","callback_query"]};
 if(SUPPORT_WEBHOOK_SECRET)body.secret_token=SUPPORT_WEBHOOK_SECRET;
 const r=await fetch("https://api.telegram.org/bot"+SUPPORT_BOT_TOKEN+"/setWebhook",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
 const data=await r.json();return res.status(data.ok?200:502).json(data);
};