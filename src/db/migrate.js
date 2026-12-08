'use strict';
require('dotenv').config(); const fs=require('fs'); const path=require('path');
async function main(){ if(!process.env.DATABASE_URL){ console.log('DATABASE_URL not set — in-memory mode needs no migrations.'); return; } const {Pool}=require('pg'); const pool=new Pool({connectionString:process.env.DATABASE_URL}); const sql=fs.readFileSync(path.join(__dirname,'../../db/migrations/001_init.sql'),'utf8'); await pool.query(sql); console.log('Migrations applied.'); await pool.end(); }
main().catch(e=>{ console.error(e); process.exit(1); });
