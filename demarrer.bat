@echo off
title Plateforme Maritime OMMP
color 1F
echo.
echo  ============================================
echo    Plateforme Decisionnelle Maritime OMMP
echo  ============================================
echo.
echo  Demarrage en cours... (patienter 20 secondes)
echo.

:: Verifier que Java est installe
java -version >nul 2>&1
if %errorlevel% neq 0 (
    color 4F
    echo  ERREUR : Java n'est pas installe sur ce PC.
    echo.
    echo  Veuillez installer Java 17 depuis :
    echo  https://adoptium.net/fr/temurin/releases/
    echo.
    pause
    exit /b 1
)

:: Verifier que le JAR existe
if not exist "%~dp0maritime-api-1.0.0-SNAPSHOT.jar" (
    color 4F
    echo  ERREUR : Le fichier maritime-api-1.0.0-SNAPSHOT.jar est introuvable.
    echo  Assurez-vous qu'il est dans le meme dossier que ce fichier .bat.
    echo.
    pause
    exit /b 1
)

:: Definir le dossier exports
set MARITIME_EXPORT_DIR=%~dp0exports

echo  Java detecte. Lancement de l'application...
echo  Ne fermez pas cette fenetre pendant l'utilisation.
echo.
echo  Une fois pret, ouvrez votre navigateur et allez sur :
echo  ^>^>  http://localhost:8080
echo.
echo  Identifiants : admin / admin123
echo  ============================================
echo.

java -jar "%~dp0maritime-api-1.0.0-SNAPSHOT.jar" --server.port=8080

echo.
echo  L'application s'est arretee.
pause
