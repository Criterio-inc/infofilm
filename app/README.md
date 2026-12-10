# Infofilm-appen

Infofilm-appen är ett litet lokalt skal runt infofilm-skillen. Den startas från Dock, öppnas i ett eget fönster och samlar hela arbetsgången på ett ställe:

| Del | Vad den gör |
|---|---|
| **Filmer** | Visar alla filmer med profil, typ, format, status och vad som är nästa steg. Du kan visa en profil i taget och sortera efter senast ändrad, profil eller titel. En film som görs just nu visar hur långt den har kommit i procent. |
| **Ny film** | En guide i sex steg, en fråga i taget: **Profil** (med bildexempel på hur en film i profilen ser ut), **Typ** (klipp eller film, och längd), **Format**, **Innehåll** (titel, ämne, målgrupp, kanal, syfte och eventuellt ett dokument), **Känsla** (stämning och bakgrundsmusik) och **Skapa**, där du ser allt du valt och kan ändra en rad i taget. Stämningen är saklig, varm, inspirerande, lekfull, allvarlig eller egna ord, så samma profil kan göra både en saklig film och en rolig. Slutkortets rad, kicker och vem som godkänner ligger under **Fler val**. Claude kan sedan börja direkt med research och manus. |
| **Filmsidan** | Leder dig genom fem steg, en sak i taget: **Manus**, **Röst**, **Bilder**, **Titta igenom** och **Leverera**. Stegraden överst visar vad som är klart. Kortet under visar nästa steg med en enda huvudknapp, vad det kostar och hur lång tid det tar. Tittar du på ett annat steg än det filmen väntar på står nästa steg överst, med en knapp dit. Medan något görs visar kortet en stapel med förlopp i procent och ungefär hur lång tid som är kvar. Claudes senaste svar visas på det steg det gällde. Du kan gå tillbaka till ett tidigare steg; ändrar du manuset eller filmen efter ett godkännande behöver du godkänna igen. |
| **Vill du ändra något?** | Skriv med egna ord, eller tryck på ett förslag, så ändrar Claude. Samtalet fortsätter där det slutade. |
| **Profilens andra filmer** | Claude känner till profilens övriga filmer: titel, längd, slutkort och manus. Därför kan du skriva "upprepa inte det som Rensa eller gallra säger" eller "samma slutkort som Varför gör vi det här". Översikten skrivs om i filmens `notes/kundens-filmer.md` varje gång Claude startar. Claude läser bara kopian och kommer inte åt de andra filmernas mappar. Bilder och scener ingår inte. |
| **Ändra själv** | Claude föreslår, du har sista ordet. I steget **Manus** har varje scen en **Ändra**-knapp: du skriver om rubriken och det berättaren säger, och filmen följer med när du sparar. I steget **Bilder** står varje bildbeskrivning i en ruta som du kan skriva i. Den sparas när du lämnar rutan. Beskrivningarna skrivs på svenska, och profilens bildstil läggs till av sig själv. Innan Claude beskriver bilderna kan du lägga till **eget underlag**: det bilderna ska visa eller undvika. En färdig bild gör du om efter din egen beskrivning med **Beskrivningen** och **Gör om**. |
| **Kostnader** | Röst och bilder kostar pengar. Kortet visar kostnaden och vad som finns kvar hos ElevenLabs och OpenRouter, och inget körs förrän du har godkänt i en ruta. Godkännandet skrivs in i `notes/log.md`. |
| **Titta igenom** | **Gör en snabbversion** renderar hela filmen i halv upplösning på några minuter, och den spelas direkt på sidan. När du eller Claude har ändrat något visar sidan att snabbversionen är gammal: den fälls ihop med klockslaget då den gjordes, och **Ser bra ut** kommer tillbaka först när du har gjort en ny. Har du redan gjort den färdiga filmen efter ändringen räknas den, och du kan titta på den i stället. |
| **Leverera** | Gör de färdiga filmerna i alla format. Kortet säger vad filmen får: musik bara om en slinga är vald, textning i bild bara om rutan är ikryssad, och undertexterna alltid som en egen fil. Väntar steget på något säger det vad som saknas. **Färdiga filer** visar bara filmerna och undertexterna, och **Visa i Finder** markerar just den filen. |
| **Musik** | Under **Profiler → Musik** lägger du in profilens bakgrundsslingor (WAV eller MP3), ger dem namn och väljer vad nya filmer får: en slinga eller ingen musik. Varje film kan välja en annan slinga eller ingen, i guiden för ny film och i steget **Titta igenom**. |
| **Musik från Suno** | I steget **Titta igenom** skriver Claude en prompt till Suno utifrån manus, brief och profilens tonalitet: Styles, Exclude styles, titel och längd, med en kopieringsknapp per fält och ett valfritt önskemål. Du gör låten i Suno, laddar ner den och lägger in den med **Ladda upp eget ljud**. Suno har inget öppet API, så själva låten görs i Suno. |
| **Profilen i en film** | En film får en kopia av profilen när den skapas. Ändrar du profilen efteråt visar filmsidan en notis, och **Visa ändringarna** listar vad som skiljer (färger, typsnitt, logga, form, bildstil, tonalitet) innan du uppdaterar. Filmens format, språk, musikval och berättarröst behålls, så inget behöver läsas in igen. Knappen finns också under **Tekniska detaljer**. |
| **Egna typsnitt** | Ladda upp typsnittsfiler (woff2, woff, ttf eller otf) under **Profiler → Logga och typsnitt**, välj **Källa: Egna typsnittsfiler**, skriv typsnittets namn och spara. Filerna kopplas till rubriker och text med en vikt gissad ur filnamnet (Regular 400, Medium 500, SemiBold 600, Bold 700 och så vidare), och sidan visar vilken fil som hör till vilken roll. |
| **Radera** | **Radera filmen** på filmsidan och **Radera profilen** på profilsidan flyttar till Infofilms papperskorg (`~/.infofilm/papperskorg`). Under **Inställningar → Papperskorgen** återställer du, raderar en post för gott eller tömmer allt. Inbyggda profiler kan inte raderas. |
| **Berättarläge** | Claude kan bygga en scen utan kort: bilden fyller hela rutan, en kamera rör sig mellan stopp som landar på orden, ljus faller in och damm svävar i ljuset, och fakta ritas ovanpå som plattor, ringar runt saker i bilden, flygande ikoner och stämplar. Filmens stämning styr hur mycket det rör sig, och kort med diagram finns kvar där siffror och jämförelser bär budskapet. Gäller filmer som skapas från och med nu. |
| **Levande kort** | Ruta i steget **Titta igenom**, påslagen för nya filmer (utom journalfilmsstilen): bilden i korten fyller hela rutan bakom kortets band och glider långsamt, med ljus och damm som i berättarscenerna. Plattorna och fakta ligger kvar där de är. |
| **Textning i bild** | Ruta i steget **Titta igenom**: det berättaren säger syns i filmen, i kortens textband och längst ned i berättarscenerna, för den som tittar utan ljud. Undertextfilen följer med ändå. |
| **Utgå från ett dokument** | I guiden för ny film, eller under **Dokumentet** i steget **Manus**, laddar du upp en presentation, en PDF eller ett Word-dokument. Appen gör en bild och text av varje sida (talaranteckningarna följer med) med LibreOffice, och Claude föreslår budskap och scener med sidhänvisningar. Vill du ändra förslaget skriver du det i rutan. När det stämmer skriver Claude manuset med dokumentet som huvudkälla: fakta som inte står i dokumentet räknas upp, och dokumentets siffror kontrolleras mot källor där det går. Filerna ligger i filmens mapp `dokument/`, men innehållet skickas till Claude. Bilderna i dokumentet visas under **Dokumentet**: kryssa i dem som ni äger rätten till, så kan du i steget **Bilder** välja en av dem för en scen i stället för en ny bild från Gemini (gratis). Varje scen visar de sidor den bygger på, i **Manus** och **Titta igenom**, och fakta som inte står i dokumentet visas innan du godkänner manuset. |
| **Röstväljare** | I steget **Röst** väljer du berättare direkt i appen: **Dina röster** (allt på ditt ElevenLabs-konto) eller **Svenska röster i biblioteket**, med förhandslyssning och filter för kön, ålder och användning, och sökning på engelska ord. Att lyssna och välja kostar inget. En röst ur biblioteket läggs till på ditt konto när du väljer den. Byter du röst när scener redan är inlästa får du veta hur mycket som läses in igen. Egna röstprov utifrån en beskrivning finns kvar. |
| **Fel** | Ett steg som inte gick förklaras med en mening om vad som hände och vad du gör. **Låt Claude titta på felet** skickar loggen till Claude. Loggar, stillbilder, Remotion Studio och projektmappen ligger under **Tekniska detaljer**. |
| **Profiler** | En profil är ramen som alla filmer i den delar: utseende, ton, röst och musik. Sidan visar **Mina profiler** (dina egna och Critero) och **Husstilar** (de färdiga stilarna: Journalfilmen, Veckorevyn, Ny tid och Ångverket). Varje kort visar tre bildexempel på hur en film i profilen ser ut, en mening om vad den passar till, färger och typsnitt. På profilens sida ser du exemplen i stort och kan börja en film i profilen direkt. Egna exempel laddar du upp där, eller tar från profilens senaste film. Profilen har fyra delar: **Underlag** (material, webbplats, designsystem), **Utseende** (logga, typsnitt, färger, form, bildstil), **Tonalitet** (hur profilen låter och vad som aldrig får förekomma) och en valfri **Verktygslåda** med berättarröst och musikslingor. **✦ Bygg profilen från materialet** låter Claude fylla i ramen och ställa frågor om identiteten, aldrig om en enskild film. **Rendera testbilder** visar resultatet i 16:9 och 1:1. Profilerna sparas i `~/Kundprofiler`, utanför repot. Inbyggda profiler, som `critero`, kopieras dit när du ändrar dem. |
| **Röst** | Under steget Röst på filmsidan skriver du röstbeskrivning och provtext, eller klistrar in ett färdigt Voice ID från ElevenLabs. **Spara som standardröst** lägger rösten i profilen, så att profilens kommande filmer får samma berättare. |
| **Inställningar** | Visar vad som saknas på datorn, och här anger du mappar och API-nycklar. Nycklarna sparas krypterade i macOS-nyckelringen (tjänsten "infofilm") och testas mot tjänsten innan de sparas. Utanför macOS hamnar de i `~/.infofilm/secrets.json`. |
| **Minne och lagring** | Under **Inställningar**. Visar datorns minne och hur en film ritas på den: antalet bilder åt gången följer minnet (två med 8 GB, fyra med 16 GB), bara en film görs i taget, och sidan varnar när minnet är ansträngt eller disken nästan full. Tabellen visar vad filmerna, verktygen, arbetsfilerna och miniatyrerna tar. **Dela verktygen** ger alla filmer samma verktyg lagrade en gång (cirka 0,7 GB per film annars). **Rensa** tar bort stillbilder och mellanlagrade filer i färdiga filmer. |

## Installera (en gång, på Macen)
```bash
git clone https://github.com/Criterio-inc/infofilm.git ~/infofilm
~/infofilm/app/macos/setup.sh
```
Skriptet gör följande:
- installerar Xcodes kommandoradsverktyg, Node, Python och ffmpeg
- lägger Python-paketen i `~/.infofilm/venv`
- länkar skillen till `~/.claude/skills/infofilm`
- installerar Claude Code om det saknas
- bygger **Infofilm.app** i `~/Applications` och öppnar den.

Till sist skrivs en sammanfattning ut av vad som fungerar.

Infofilm är en riktig Mac-app med eget fönster och egen ikon. Högerklicka på ikonen i Dock och välj **Alternativ → Behåll i Dock**. Logga in i Claude Code en gång med `claude` i Terminalen, och lägg in API-nycklarna under **Inställningar** i appen.

Uppdatera så här:
```bash
cd ~/infofilm && git pull && app/macos/make-app.sh
```

## Så fungerar det
- **Infofilm.app** (`macos/main.swift`) visar appen i ett eget fönster och kör `start.sh`, som startar servern (`node server.mjs`, port 4747, nås bara från den här datorn).
  - Stänger du fönstret ligger appen kvar i Dock. Klicka på ikonen så kommer fönstret tillbaka.
  - **⌘Q** avslutar appen och servern. Om en rendering pågår frågar appen först.
  - Länkar och Remotion Studio öppnas i din vanliga webbläsare.
  - Saknas Xcodes kommandoradsverktyg byggs i stället ett startskript, som öppnar appen i ett Chrome-fönster.
- Ikonen ritas av `macos/make_icon.py` enligt Apples ikonrutnät.
- Knapparna kör skillens egna verktyg i projektmappen (`tools/build_timeline.py`, `review.mjs`, `render.sh`, `voice/narrate.py`, `art/gen.py`). Loggen strömmas till rutan **Aktivitet**.
- Claude körs som `claude -p` i projektmappen med skillen. Claude får läsa, skriva och köra skillens gratisverktyg, och får söka på webben. De betalda stegen är spärrade för Claude och görs bara med appens knappar efter ditt godkännande.
- Filmerna hamnar i `~/Filmer`, eller i den mapp du väljer under **Inställningar**. Egna profiler kan ligga i en separat mapp, som du också anger där.
- Verktygen som ritar en film (Remotion och dess Chrome) ligger en gång i `~/.infofilm/verktyg`. Varje film får en APFS-klon av dem: en egen mapp som inte tar eget utrymme på disken. En ny film är därför klar på några sekunder. Skriptet är `skills/infofilm/scripts/share_tools.sh`.
- Listor och gallerier visar miniatyrer (`~/.infofilm/cache/thumbs`) i stället för originalbilderna, så att fönstret drar lite minne.
- Loggar finns i `~/.infofilm/server.log` och `~/.infofilm/launcher.log`.

Appen har inga beroenden utöver Node. Den behöver ingen `npm install` och har inget byggsteg.
