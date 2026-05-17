# Lancer la plateforme Maritime OMMP

## Prérequis à installer une seule fois

| Outil | Lien | Version |
|-------|------|---------|
| Java JDK | https://adoptium.net/fr/temurin/releases/ | 17 ou + |
| Node.js | https://nodejs.org/fr | 18 ou + |

---

## 1. Cloner le projet

```powershell
git clone https://github.com/Abirbnsaid/ETL_DW
cd ETL_DW
```

---

## 2. Lancer le Backend (Spring Boot)

Ouvre un terminal dans le dossier `backend/maritime-api/` :

```powershell
cd backend/maritime-api
$env:MARITIME_EXPORT_DIR="C:\Users\<TON_NOM>\Desktop\abir\exports"
& "C:\Program Files\apache-maven-3.9.15-bin\apache-maven-3.9.15\bin\mvn.cmd" spring-boot:run
```

> Attendre le message `Started MaritimeApplication` (environ 15 sec).
> **Ne pas fermer ce terminal.**

---

## 3. Lancer le Frontend (Angular)

Ouvre un **deuxième terminal** dans le dossier `frontend/maritime-ui/` :

```powershell
cd frontend/maritime-ui
npm install
npx ng serve
```

> Attendre `Application bundle generation complete`.

---

## 4. Ouvrir dans le navigateur

```
http://localhost:4200
```

**Login :** `admin` / `admin123`

---

## Notes

- Le dossier `exports/` doit exister avec les fichiers JSON du ML.
- Si `ng` n'est pas reconnu : `npm install -g @angular/cli`
- Si `mvn` n'est pas reconnu : remplacer par le chemin complet `& "C:\Program Files\apache-maven-...\bin\mvn.cmd"`
- Adapter `MARITIME_EXPORT_DIR` avec le vrai chemin du dossier `exports\` sur le PC
