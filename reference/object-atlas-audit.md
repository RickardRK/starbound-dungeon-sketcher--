# Vanilla object atlas audit (vs builtin-resources.js)

- vanilla objects parsed: 2879 / 2879 (comment-tolerant JSON parser; strict parser had skipped 141)
- orientations: 4309 = builtin index hit 1986 + same image coverage 646 + no image field 1627 + candidate missing 50
- mirror-equivalent among candidates: 3
- TRUE missing: 47 (all source PNGs exist)

## Missing (name, orientationIndex, source image)

- ancientpressureplate @1: ancientpressureplateceiling.png
- classiclight @1: classiclightleft.png
- teslaspike @1: teslaspiketopleft.png
- avianpressureplate @1: avianpressureplateceiling.png
- bardoor2sideways @1: bardoor2left.png
- foundryelevatorlong @1: foundryelevatorlongbottom.png
- foundryelevatorshort @1: foundryelevatorshortbottom.png
- icemachine @1: icemachineright.png
- reeddesk @1: reeddeskright.png
- prismbed @1: prismbed_flip.png
- prismchair @1: prismchair_flip.png
- prismtable @1: prismtable_flip.png
- plantbiolight @1: plantbiolightleft.png
- durasteelelevatorlong @1: durasteelelevatorlongbottom.png
- durasteelelevatorshort @1: durasteelelevatorshortbottom.png
- electriclight @1: electriclightleft.png
- mechanicalelevatorlong @1: mechanicalelevatorlongbottom.png
- mechanicalelevatorshort @1: mechanicalelevatorshortbottom.png
- minifridge @1: minifridgeright.png
- woodenelevatorlong @1: woodenelevatorlongbottom.png
- woodenelevatorshort @1: woodenelevatorshortbottom.png
- medievaltorch @1: medievaltorchleft.png
- signarmorshop @1: signarmorshopleft.png
- signforge @1: signforgeleft.png
- signinn @1: signinnleft.png
- signproduce @1: signproduceleft.png
- signweaponshop @1: signweaponshopleft.png
- mysteriouslight @1: mysteriouslightceilingleft1.png
- bunkerdesk @1: bunkerdeskright.png
- bunkerdisplay1 @1: bunkerdisplay1rightpreview.png
- bunkerdisplay2 @1: bunkerdisplay2rightpreview.png
- bunkerdisplay3 @1: bunkerdisplay3rightpreview.png
- fridge @1: fridgeright.png
- jukebox @1: jukebox.png
- prisonexitsign @1: prisonexitsignright.png
- floodlightsmall @1: floodlightsmallground.png
- floodlightsmallflickering @1: floodlightsmallflickeringground.png
- greenredlight @1: greenredlightleft.png
- saloonlight @1: saloonlightleft.png
- penguinbay @1: previewright.png
- signdispenser @1: signdispenserright.png
- signstore @1: signstoreright.png
- peacekeepervendingmachine @1: peacekeepervendingmachine.png
- stationbackgroundbendbot @1: bendbot.png
- stationbackgroundbendtop @1: bendtop.png
- stationbackgroundtjuncvertical @1: tjuncvertical.png
- tier1spotlight @1: tier1spotlightceilingleft1.png

## Supplement generated

- `object-supplement.js` maps object name + orientationIndex -> copied source PNG / frames / size / anchors.
- PNG copies: 47; frames files: 31.
