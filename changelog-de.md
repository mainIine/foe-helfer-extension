## Extension Changelog

##### 5.1.1.0
**Update**

- FP-Sammler:
  - Forge-Punkte vom Motivieren und Polieren stehen mit eigenem Namen in der Liste

- Statistik:
  - Neuer Reiter bei den Belohnungen: alles, was dir Motivieren und Polieren einbringt, auch per „Allen helfen“
  - Mit den Funden vom Saatgut-Tresor, Friedensturm und Regenwald-Projekt

**Bugfixes**

- Alles-Einsammeln-Blocker:
  - Blockiert nicht mehr, wenn nur noch ein geplündertes Gebäude unmotiviert ist
  - Bleibt nach dem Spielstart nicht mehr hängen

- Blaue Galaxie:
  - Schlägt keine geplünderten Gebäude mehr vor

- Produktionsübersicht:
  - Geplünderte Gebäude stehen nicht mehr als „Fertig“ in der Liste
  - Sofort aktuell, wenn du eine Produktion beschleunigst oder eine Plünderung wegräumst

- Siedlungen:
  - Die Produktion pro 5 Stunden stimmt auch nach dem Verschieben von Straßen und Gebäuden sofort

- Statistik:
  - Reiter bleiben auch bei langen Texten in der Kopfzeile, z. B. auf Französisch oder Polnisch

- Stadtübersicht:
  - Eine offene Karte zeigt in Siedlungen und Quanten-Invasion sofort, was du baust, abreißt oder wegräumst
  - Neu gesetzte Straßen schließen die Gebäude daneben sofort wieder an

---

##### 5.1.0.1
**Bugfixes**

- Datenschutz:
  - Dein Name und dein Porträt gehen nur noch an foe-helper.com, wenn dein API-Token eingetragen ist
  - Beim Öffnen eines LGs werden nur noch Kosten, Boni und Belohnungen übertragen, keine Spieler und keine Gilden mehr

- Geräte-Sync:
  - Andere Browser-Erweiterungen haben keinen Zugriff auf die Daten des Helfers

- Menü:
  - Fehlt nach einem Update des Helfers nicht mehr, der Hinweis auf die neue Version lässt sich wieder schließen
  - Erscheint auch, wenn der Browser die gespeicherten Daten des Helfers nicht öffnen kann, z. B. bei voller Festplatte

---

##### 5.1.0.0
**Neu**

- Geräte-Sync:
  - Statistik, Gildendaten, Investitionen, FP-Sammler und mehr bleiben auf allen deinen Geräten gleich
  - Gespeichert in deinem eigenen Cloud-Speicher

- Bestandsalarm:
  - Meldung bei knappen Gütern, Gildengütern und Einheiten und bei fast vollen Währungen
  - Auf Wunsch auch aufs Handy (Push-Zentrale oder 🔔 in der Statistik)

**Update**

- Blaue Galaxie:
  - Bevorzugte Gebäude auswählen, sie stehen dann ganz oben (Zahnrad der Box)

- Brett-Belohnungen:
  - Abgeholte Belohnungen bleiben mit ✓ durchgestrichen am Ende der Liste

- Effizienzbewertung:
  - Der Export enthält die ID des Gebäudes

- Event-Cockpit:
  - Lässt sich in ein eigenes Fenster auslagern
  - Tipps für viele weitere Aufgaben, z. B. Gebäude errichten, Güter spenden, Armeen und Verhandlungen
  - Tipps nennen zuerst, was schon in deinem Inventar liegt
  - Tipps nennen das Kit, das viele Produktionen auf einmal fertig macht

- Gebäude-Tooltip:
  - Zeigt den eingezogenen historischen Verbündeten mit Bild, Stufe und Kampfwerten

- Gildengefechte:
  - Snapshot-Log mit jedem einzelnen Eintrag exportieren (Zahnrad der Box)

- Historische Verbündete:
  - Boost-Matrix als CSV oder JSON exportieren (Zahnrad der Box)

- Investitionen:
  - Offene und abgeschlossene Stufen als CSV oder JSON exportieren (Zahnrad der Box)

- LG-Güterplaner:
  - Gebäude sind nach Zeitalter sortiert, das passende zuerst, dann nach Gütern
  - Bereits umgestellte Gebäude stehen grün oben in der Liste
  - Zeilen lassen sich per Klick markieren

**Bugfixes**

- Ausgelagerte Fenster:
  - Kopieren in die Zwischenablage funktioniert

- Blaue Galaxie:
  - Eingesammelte Gebäude tauchen nicht mehr nach einer halben Stunde wieder in der Liste auf

- Event-Cockpit:
  - Tipp zum Ausgeben von Forge-Punkten nennt zuerst die LGs, deren Stufe am weitesten ist

- Export:
  - Texte mit Semikolon verschieben die Spalten nicht mehr, Erklärungen unter der Tabelle bleiben draußen

- Gildengefechte:
  - Kalender im Snapshot-Log markiert den gewählten Zeitraum

- Historische Verbündete:
  - Aufgelöste Verbündete verschwinden sofort aus der Übersicht und zählen beim Gebäude nicht mehr mit
  - Deine Verbündeten zählen in fremden Städten nicht mehr bei Gebäuden mit

- Kalender:
  - Anzahl der Tage steht beim Auswählen in deiner Sprache

- LG-Güterplaner:
  - Auf- und zugeklappte Zeitalter bleiben auch nach dem Neuladen des Spiels so
  - Spalte „Tage“ ist auch auf Spanisch und Französisch ganz zu sehen

- LG-Rechner und LG Fördern:
  - Eigene Gold-Prozente bleiben erhalten, auch mit Mäzen-Bonus (Gold) aus der Forschung

- Menü:
  - Verschobene Icons landen auch in der unteren Leiste und in der Box genau dort, wo du sie loslässt

- Neuigkeiten:
  - Beim ersten Start auf einem neuen Gerät erscheint nur noch die neueste Ankündigung statt aller alten

- Siedlungen:
  - Die Produktion pro 5 Stunden stimmt nach Bau, Abriss und neuen Straßen sofort

- Stadtübersicht:
  - Entfernte Hindernisse in Siedlungen und Quanten-Invasion verschwinden von der Karte
  - Straßen setzen oder abreißen ändert sofort, welche Gebäude angeschlossen sind
  - Gebäude an zweispurigen Straßen zählen als angeschlossen

- Statistik:
  - Delta-Ansicht behält die Farben der Güter, wenn mehrere Zeitalter gewählt sind
  - Delta-Ansicht zeigt die Balken am richtigen Tag und sauber gestapelt
  - PNG, Tabelle und CSV sind jetzt gut sichtbare Buttons in der Leiste oben, die Tabelle ist wieder lesbar
  - Buttons und Diagramm reagieren auch im ausgelagerten Fenster
  - Zeitraum lässt sich auch im ausgelagerten Fenster wählen, der heutige Tag ist immer dabei
  - Schmal gezogenes ausgelagertes Fenster schneidet die Buttons nicht mehr ab

---

##### 5.0.3.0
**Update**

- Shop-Assistent:
  - Neue Spalte „Werte“ mit Effizienz, FP, Gütern und Kampfwerten (im Zahnrad wählbar)

**Bugfixes**

- Effizienz, Tooltip und Gildenmitglieder:
  - Gildengüter z. B. des Fliegerkorps-Hangars zählen jetzt

- Erhabene Gebäude:
  - Ablauf-Meldungen kommen nicht mehr doppelt

- LG-Rechner:
  - Gespeicherte Gold-Prozente folgen einem gestiegenen Mäzen-Bonus (Gold)

- Stadtübersicht:
  - Erweiterungszähler zählt auch nach dem Öffnen der Karte gesetzte Erweiterungen

---

##### 5.0.2.0
**Update**

- Anleitung:
  - Doku in allen 22 Sprachen, die [?]-Knöpfe öffnen sie in deiner Sprache

- Effizienzbewertung:
  - Neue Spalte „Güter, ältere Zeitalter“ (standardmäßig aus)

- Event-Cockpit:
  - Event-Quests in Kästen wie im Spiel, „ODER“-Linie für Alternativen

- Gildengefechte:
  - Rennen-Knopf (🏁) auch, wenn neben dem Ziel vorher ein Sektor für Gegner aufgeht

- Sprachen:
  - Alle 22 Sprachen des Spiels – neu sind Finnisch, Japanisch, Norwegisch und Thai

- Übersetzungen:
  - Alle Sprachen vollständig übersetzt, Fehlübersetzungen korrigiert

**Bugfixes**

- Datumsauswahl:
  - Monats- und Tagesnamen auf Dänisch

- Erhabene Gebäude:
  - Restzeit in deiner Sprache

- Event-Cockpit:
  - Tipp „keine Produktionsstätte“ ohne leeres Zeitalter

- Merger-Spiel:
  - Vertauschte Tooltips für Arbeitskräfte und Fußbälle

- Powerleveln:
  - Fenster ruckt beim Öffnen nicht mehr nach rechts

- Statistiken:
  - Gildenkasse und Güter zeigen an, ob stündlich oder täglich

- Technologien:
  - Fenstertitel „Forschungskosten“ nicht mehr abgeschnitten

---

##### 5.0.1.0
**Update**

- Effizienzbewertung:
  - Neuer Reiter „LG-Stufen“ – zeigt für jedes deiner Legendären Bauwerke, wie es auf den Stufen 101, 200/201, 301, 401 und 500 abschneiden würde, bewertet mit deinen eigenen Einstellungen. Die Farben von Rot bis Grün vergleichen mit dem Durchschnitt deiner Stadt, ein Tooltip schlüsselt jede Stufe auf, und Boni, die die Bewertung nicht erfasst, stehen daneben. Die gewohnte Liste aller Gebäude erreichst du über den Knopf „Alle Gebäude“ (bisher „Ergebnis“)
  - Die Reiter über den Einstellungen heißen „Profil 1“, „Profil 2“ … statt nur „1“, „2“ – jedes Profil ist ein eigener Satz Erwartungswerte, per Klick wechselst du zwischen ihnen, ein weiteres legst du mit „Duplizieren“ an. Passend dazu heißen die Knöpfe darunter „Profile exportieren“ und „Profile importieren“

- Gildengefechte:
  - Ein Doppelklick auf einen Sektor im Countdown-Reiter oder im Fenster „Fokus-Ziele“ öffnet ihn im Spiel, bereit zum Kämpfen oder Verhandeln (Chrome und Edge)
  - Das Fenster „Fokus-Ziele“ zeigt auf Wunsch auch die Sektoren, die deine Gilde gesperrt hat – mit Handsymbol und blauem Rand, so fällt sofort auf, wenn dort jemand angreift (Einstellung in der Gildengefechte-Box)
  - Der Sektor-Alarm nennt die Uhrzeit der Entsperrung, z. B. „Provinz E3A wird entsperrt – 14:57:09“ – auch im Push aufs Handy. Die Meldungen des Gildenkanals nennen sie ebenfalls, in der Ortszeit des jeweiligen Handys
  - Beim Kopieren von Sektoren lässt sich das Rennen-Zeichen (🏁) des Gildenkanals mitkopieren – neuer Haken in den Einstellungen unter „Kopieren“
  - Rennen (🏁) gleichen sich zwischen allen Helfern im Gildenkanal ab – setzt oder entfernt ein anderer Gefechtsoffizier ein Rennen, siehst du das nach spätestens einer halben Minute, solange die Gildengefechte-Box oder das Fenster „Fokus-Ziele“ offen ist
  - Der Rennen-Knopf (🏁) erscheint nur an Fokus-Zielen, an die noch eine weitere Gilde grenzt – ohne Gegner gibt es kein Rennen

- Produktionsübersicht:
  - Die Sondergüter-Ansicht (★) zeigt das Zeitalter des Sonderguts statt das des Gebäudes – bei Gebäuden mit Sondergütern mehrerer Zeitalter als Spanne

- Push-Zentrale:
  - Handy, Discord, ntfy und der Gildenkanal stehen jeweils in einem eigenen Kasten mit einer kurzen Zeile, wofür sie gut sind; der QR-Code öffnet sich direkt im passenden Kasten
  - Rennen im Gildenkanal – Gefechtsoffiziere markieren im Gildengefecht ein Fokus-Ziel mit 🏁 als Rennen, und wer auf dem Handy „nur Rennen“ wählt, bekommt nur diese statt aller Fokus-Ziele
  - „Link kopieren“ im Gildenkanal kopiert nur noch den Link selbst, ohne „https://“ und ohne Text davor – so stuft ihn der Spiel-Chat nicht mehr als Spam ein

**Bugfixes**

- Blaue Galaxie:
  - Güter und Gildengüter zeigen jetzt dieselben Mengen wie das Spiel – dein Güter-Bonus wird mitgerechnet

- City Builder:
  - Zweispurige Straßen liegen im Plan immer bündig aneinander – um ein Feld versetzte 2x2-Stücke lässt das Spiel nicht bauen

- Effizienzbewertung und Produktionsübersicht:
  - Die Gildengüter des Observatoriums ab Stufe 101 zählen vollständig – bisher wurde nur ein Teil davon gezählt

- Gildengefechte:
  - Elf Sektoren heißen jetzt überall wie auf der Karte – X1X und A2A bis F2A auf der Wasserfall-Karte, A1M, B1O, C1N und D1B auf der Vulkan-Karte. Bisher fehlte ihnen in Listen, kopiertem Text, Alarmen und Pushes der dritte Buchstabe (z. B. „F2“ statt „F2A“)

- LG Rechner:
  - Zahlt ein anderer Spieler in dein LG ein, während der Rechner offen bleibt, gilt der Platz sofort als belegt – bisher zog der Rechner die FP nur von der Summe ab, ohne einen Platz zu füllen, und zeigte das LG bis zum Neuöffnen als überzahlt an

- Push-Zentrale:
  - Ins Feld für den Gildenlink lässt sich wieder tippen und mit Strg+V einfügen – bisher ging nur Rechtsklick → Einfügen

---

##### 5.0.0.0
**Neu**

- Push-Zentrale:
  - Push-Nachrichten aufs Handy für alles, was man gern vergisst: die GEX kurz vor Ende, wenn dein Ziel noch nicht geschafft ist (mit Stand, z. B. „52/64“), die PvP-Arena, bevor die Versuche voll sind und Nachschub verfällt (beides auf Wunsch kurz vorher noch einmal), die Ernte in Quanten-Invasion und Siedlung (setzt die Glocke „Alles fertig“ von selbst) und die Fokus-Ziele der Gildengefechte. Auf Wunsch kommt jede Erinnerung und jeder andere Alarm des Helfers aufs Handy und klingelt dort sogar bei geschlossenem Browser – am einfachsten ohne App und ohne Konto: koppeln, QR-Code mit der Handy-Kamera scannen, Mitteilungen erlauben (auf dem iPhone über den Home-Bildschirm). Alternativ über die kostenlose App ntfy (ebenfalls per QR-Code) oder über Discord mit Ping, solange der Browser läuft

- QI-Lagebild:
  - Alle offenen Knoten der Quanten-Invasion auf einen Blick, live mit Fortschritt und beteiligten Spielern. Ziele der Gildenleitung stehen oben, dazu Bosse und Festungen mit ihrem Stand, Schritte ab deiner Position und die Wirkung von Garnisonen & Co. Mit einem Klick geht die Übersicht an Discord oder als Text in den Gildenchat

**Update**

- Event-Cockpit:
  - Zur Aufgabe „Die Bevölkerung begeistert machen“ zeigt das Cockpit, wie viel Zufriedenheit noch fehlt, und nennt alle Wege dorthin – Gebäude aus dem Inventar aufstellen, Gebäude vorübergehend einlagern oder Dekorationen aus dem Baumenü bauen

- Gildengefechte:
  - Sektoren im Reiter „Fortschritt“ lassen sich jetzt auch an Discord und Web Requests schicken, und der neue Platzhalter #progress nennt in Vorlagen den Fortschritt der Gilden im Sektor (z. B. „Gilde A 120/200, Gilde B 40/200“)

- Investitionen:
  - Neuer Reiter „Abgeschlossene Stufen“ – listet die LG-Stufen der letzten Tage, in die du eingezahlt hast, mit deinem Platz, deiner Einzahlung, Belohnung und Gewinn. Wurdest du nach deiner letzten Einzahlung überboten, ist die Zeile rot markiert

- LG Rechner:
  - Plätze, die im Chat schon vergeben, aber noch nicht eingezahlt sind, reservierst du mit einem Klick auf das Schloss neben der Platznummer. Sie zählen dann als belegt und fehlen im Kopiertext. Die Reservierung bleibt bis zum Stufenaufstieg gespeichert und löst sich von selbst, sobald die passende Einzahlung kommt

- Marktübersicht:
  - Merkt sich alle Filter samt der gewählten Güter bis zum nächsten Besuch; ein Knopf setzt sie zurück

- Neues Logo:
  - Der FoE Helper hat ein frisches Symbol – in der Browserleiste, im Fenster hinter dem Symbol und in den Mitteilungen, jetzt auch auf hochauflösenden Bildschirmen gestochen scharf

- Powerleveln:
  - Neben dem Eigenanteil jeder Stufe steht die laufende Summe bis zu dieser Stufe

- Push-Zentrale:
  - Gildenkanal – ein Link für den Gildenchat, und die Fokus-Ziele der Gildengefechte klingeln kurz vor der Entsperrung auf den Handys der ganzen Gilde (auf Wunsch auch das Ende der GEX). Abonnieren kann jeder in der Gilde, auch ohne FoE Helper – ein Handy reicht. Wer den Link am Rechner öffnet, bekommt einen QR-Code fürs Handy; jeder Helfer mit dem Link meldet die Ziele mit, und „Neuer Code“ sperrt ehemalige Mitglieder aus

**Bugfixes**

- Englisch:
  - Datum und Uhrzeit zeigen keine 24-Stunden-Zeit mit „am/pm“ mehr (z. B. „15:50:00 pm“)

- Event-Cockpit:
  - Aufgaben mit Minuten-Produktionen (z. B. „13-mal eine 15-Minuten-Produktion fertigstellen“) bekommen jetzt ebenfalls einen Tipp

- Gebäude-Markierung:
  - Markierungspfeile (Gebäudesuche, LG-Güterplaner, Sektoren der Gildengefechte) funktionieren mit dem neuen Spiel-Client wieder – kein „in diesem Browser nicht unterstützt“ mehr in Chrome und Edge

- LG-Spürhund:
  - Ein Stufenbereich mit beiden Feldern (z. B. 80 bis 100) lässt die Liste nicht mehr leer

- Produktionsübersicht:
  - Gebäude, die Sondergüter zusammen mit anderen Rohstoffen produzieren (z. B. Didukh-Traum, Piratenschatzbucht), stehen wieder bei den Sondergütern statt „Du hast keine Gebäude in dieser Kategorie“

- Statistiken:
  - Ein eigener Zeitraum, der bis heute reicht, zeigt wieder Daten statt eines leeren Diagramms

---

Ältere Versionen: [4.x](https://github.com/mainIine/foe-helfer-extension/blob/master/changelog/4.x-de.md) · [3.x](https://github.com/mainIine/foe-helfer-extension/blob/master/changelog/3.x-de.md)
