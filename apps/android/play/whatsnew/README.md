# Notes de version Google Play (« Nouveautés »)

Textes de la prochaine version envoyée sur la piste alpha : `en-US.txt` et `fr-FR.txt`, 500 caractères
au plus chacun (limite de Play). `KaonaManifestHardeningTest` vérifie la longueur, et que ce qui se
synchronise seulement après un accord est annoncé ainsi.

## Pourquoi

Les notes envoyées avec la 2.4.3 (243) étaient inexactes : elles annonçaient un presse-papiers
« dans les deux sens, par votre Compte Kaolu ». La 243 n'envoyait que du téléphone vers l'ordinateur,
après un appairage entre les deux appareils, pas par le compte. Play ne permet pas de remplacer les
notes d'une version déjà sur la piste : elles sont corrigées avec la 2.4.4 (244), qui ajoute la
réception des éléments de l'ordinateur.

## Envoi

L'envoi reste manuel, avec le script de kaona-studio. Les notes se passent par fichier : le script les
lit en UTF-8. Ne pas les lire avec `Get-Content` sans `-Encoding utf8` (PowerShell 5.1 lit alors les
accents en ANSI et Play affiche « RÃ©unions »).

```powershell
node ..\kaona-studio\scripts\play-upload.mjs --app flow --version-code 2120 --track internal `
  --notes-file apps\android\play\whatsnew\en-US.txt `
  --notes-fr-file apps\android\play\whatsnew\fr-FR.txt
```
