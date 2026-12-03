# StreamAI — 24x7 Free Cloud Deploy Guide (Har Mobile Par Chalane Ke Liye)

Is guide se aapko ek **permanent free `https://` link** milega jo kisi bhi mobile par 24x7 chalega (aapka phone band hone par bhi), aur har mobile par PWA Install bhi hoga.

---

## Method 1: Hugging Face Spaces (Sabse Aasaan — Bina Git/Terminal Ke, Free)

1. Browser mein [huggingface.co/spaces](https://huggingface.co/spaces) kholein aur free account login karein.
2. **Create new Space** dabayein:
   - **Space name**: `streamai` (ya koi bhi naam)
   - **Select SDK**: **Docker** -> **Blank**
   - **Visibility**: Public (ya Private)
   - **Create Space** par click karein.
3. Apne Space ke **Files** tab mein jaayein -> **Add file -> Upload files** par click karein aur `streamai-pwa` folder se yeh files upload karein:
   - `Dockerfile`
   - `requirements.txt`
   - `server.py`
   - `public/` folder (poora folder ya andar ki saari files `public/` path ke saath)
4. **Commit changes to main** dabayein.
5. 1–2 minute mein Space **Running** ho jayega aur aapko ek permanent link milega (jaise `https://yourname-streamai.hf.space`) — ise **kisi bhi mobile** par khol kar PWA install kar sakte hain!

---

## Method 2: Render.com (GitHub ke saath Free)

1. `streamai-pwa` folder ko apne ek **GitHub repository** mein upload/push karein (`Dockerfile`, `requirements.txt`, `server.py`, `render.yaml`, `public/`).
2. [dashboard.render.com](https://dashboard.render.com) par login karein -> **New + -> Web Service**.
3. Apna GitHub repo select karein — Render `Dockerfile` aur `render.yaml` automatically detect kar lega (**Free** plan select karein).
4. **Deploy Web Service** par click karein -> kuch hi minutes mein permanent `https://streamai-pwa.onrender.com` link mil jayega.

*(Note: Agar kisi cloud server IP par YouTube direct stream kabhi block kare to app automatically **Clean Embed** mode mein switch ho kar bina rukawat video chalati rahegi.)*
