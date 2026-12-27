# Changelog

Changes per release, with the GitHub issue each one belongs to. Releases and their full notes:
https://github.com/vispecta-app/vispecta/releases

This file is updated when a release is made, from the pull requests merged since the last one (not in each pull request).

## Unreleased

## 2026.12.03 – 23.12.2026

### Added
- **Profile window** ([#299](https://github.com/vispecta-app/vispecta/pull/299), [#300](https://github.com/vispecta-app/vispecta/pull/300), [#301](https://github.com/vispecta-app/vispecta/pull/301), [#302](https://github.com/vispecta-app/vispecta/pull/302), [#305](https://github.com/vispecta-app/vispecta/pull/305), [#306](https://github.com/vispecta-app/vispecta/pull/306), [#309](https://github.com/vispecta-app/vispecta/pull/309), [#310](https://github.com/vispecta-app/vispecta/pull/310), [#355](https://github.com/vispecta-app/vispecta/pull/355)): the longitudinal profile live next to the 3D view
  with labelled vertical geometry, measuring, bands (terrain, design height, difference, gradient, curvature, cant,
  design speed), notes, silhouettes, scale, sheets and a title block.
- **Tiled A4 printing** ([#351](https://github.com/vispecta-app/vispecta/pull/351), [#370](https://github.com/vispecta-app/vispecta/pull/370), [#380](https://github.com/vispecta-app/vispecta/pull/380), [#403](https://github.com/vispecta-app/vispecta/pull/403)) with trim and registration marks, sheet names, neighbour references and a
  key plan page; **plan extracts along an alignment** ([#393](https://github.com/vispecta-app/vispecta/pull/393)); **drawing sheets** with sections and 3D views ([#413](https://github.com/vispecta-app/vispecta/pull/413)).
- **Drawings:** dimensions and element labels ([#385](https://github.com/vispecta-app/vispecta/pull/385)), edges behind the cut and hidden lines ([#407](https://github.com/vispecta-app/vispecta/pull/407)), line rules
  for SVG/PDF ([#412](https://github.com/vispecta-app/vispecta/pull/412)), and DXF with an office layer standard and blocks per element ([#397](https://github.com/vispecta-app/vispecta/pull/397)).
- **Sections and selection:** vertical cut through two points, turnable section box and work areas ([#363](https://github.com/vispecta-app/vispecta/pull/363)), box
  selection ([#352](https://github.com/vispecta-app/vispecta/pull/352)), look at a face and free orbit ([#360](https://github.com/vispecta-app/vispecta/pull/360)), move or rotate a model ([#356](https://github.com/vispecta-app/vispecta/pull/356)), tangent point
  marks ([#307](https://github.com/vispecta-app/vispecta/pull/307)).
- **View:** render styles and background colour ([#381](https://github.com/vispecta-app/vispecta/pull/381)), lighting, ambient occlusion and ground shadow ([#400](https://github.com/vispecta-app/vispecta/pull/400)),
  exploded and split view, hover highlight and a scale figure ([#404](https://github.com/vispecta-app/vispecta/pull/404)), 4D from `IfcTask` ([#398](https://github.com/vispecta-app/vispecta/pull/398)), instanced
  geometry ([#365](https://github.com/vispecta-app/vispecta/pull/365)).
- **Command palette** with scene queries ([#369](https://github.com/vispecta-app/vispecta/pull/369)) and **custom keyboard shortcuts** ([#383](https://github.com/vispecta-app/vispecta/pull/383)).
- **Dashboard** with cross-filtering, area limits, issues over time and a PNG/PDF page ([#387](https://github.com/vispecta-app/vispecta/pull/387), [#401](https://github.com/vispecta-app/vispecta/pull/401)).
- **Entity inspector, model statistics and material layers** ([#364](https://github.com/vispecta-app/vispecta/pull/364)); zones, systems, groups and types in the
  model tree ([#366](https://github.com/vispecta-app/vispecta/pull/366)).
- **Schema validation** ([#341](https://github.com/vispecta-app/vispecta/issues/341), [#426](https://github.com/vispecta-app/vispecta/pull/426)): IFC schema and EXPRESS rule
  findings per rule, linked to the element, with HTML, CSV and BCF export.
- **Standard property sets** from buildingSMART templates, and undo/redo for all IFC edits ([#427](https://github.com/vispecta-app/vispecta/pull/427)).
- **Change class** and **properties from a CSV/XLSX rule table** ([#429](https://github.com/vispecta-app/vispecta/pull/429)).
- **Only IFC annotations** in cross sections: crossings of IfcAnnotation curves are annotated ([#430](https://github.com/vispecta-app/vispecta/pull/430)).
- **IDS editor** ([#371](https://github.com/vispecta-app/vispecta/pull/371), [#389](https://github.com/vispecta-app/vispecta/pull/389)) and a richer IDS result view ([#391](https://github.com/vispecta-app/vispecta/pull/391)).
- **Compare versions** without GlobalIds ([#357](https://github.com/vispecta-app/vispecta/pull/357)), **clash** exceptions and groups ([#362](https://github.com/vispecta-app/vispecta/pull/362)), **review flags**
  ([#358](https://github.com/vispecta-app/vispecta/pull/358)), station and offset in new BCF issues ([#396](https://github.com/vispecta-app/vispecta/pull/396)).
- **Digital signatures** of IFC files are shown and checked offline ([#367](https://github.com/vispecta-app/vispecta/pull/367)).
- **Measuring:** laser distances from a face and imperial units ([#354](https://github.com/vispecta-app/vispecta/pull/354)).
- **Geotechnics:** strata per soil type with volumes ([#390](https://github.com/vispecta-app/vispecta/pull/390)), borehole logs ([#399](https://github.com/vispecta-app/vispecta/pull/399)), a soil layer from an offset
  ([#392](https://github.com/vispecta-app/vispecta/pull/392)), hatched soil layers in sections and profiles ([#415](https://github.com/vispecta-app/vispecta/pull/415)).
- **Formats:** IFCZIP ([#353](https://github.com/vispecta-app/vispecta/pull/353)), ifcXML ([#402](https://github.com/vispecta-app/vispecta/pull/402)), OBJ/PLY meshes and PTX scans ([#359](https://github.com/vispecta-app/vispecta/pull/359)), GLB/glTF/STL export
  ([#388](https://github.com/vispecta-app/vispecta/pull/388)), offline HTML viewer and 3D PDF ([#421](https://github.com/vispecta-app/vispecta/pull/421)), COBie 2.4 ([#368](https://github.com/vispecta-app/vispecta/pull/368)), report logo and a BI data export ([#361](https://github.com/vispecta-app/vispecta/pull/361)).
- **Railway sample:** power line, road bridge with alignment, ground model, utilities, breaklines, boreholes, screen
  roofs, safety barriers and a cutting with sheet pile walls ([#431](https://github.com/vispecta-app/vispecta/pull/431)), all in English ([#382](https://github.com/vispecta-app/vispecta/pull/382), [#394](https://github.com/vispecta-app/vispecta/pull/394), [#419](https://github.com/vispecta-app/vispecta/pull/419)); IfcAnnotation curves are drawn as lines.
- **GitHub button** in the About dialog ([#379](https://github.com/vispecta-app/vispecta/pull/379)).
- **Station panel** ([#285](https://github.com/vispecta-app/vispecta/pull/285), [#217](https://github.com/vispecta-app/vispecta/pull/217)):
  go to a station, a draggable station marker with a coordinate readout, *Cross section here* and drive-along in one panel.
- **Black (OLED) theme** ([#284](https://github.com/vispecta-app/vispecta/pull/284)).
- **Cross-section sets** ([#218](https://github.com/vispecta-app/vispecta/issues/218)): named station lists on an
  alignment (typed, CSV, from selected elements or round stations) for section series and stepping; export a series
  from the set ([#264](https://github.com/vispecta-app/vispecta/issues/264)), an overview of all its sections
  ([#263](https://github.com/vispecta-app/vispecta/issues/263)), a set picker and label in the section window
  ([#267](https://github.com/vispecta-app/vispecta/issues/267)), and an entry in the Section menu
  ([#270](https://github.com/vispecta-app/vispecta/issues/270)).
- **Section series as DXF/SVG** ([#265](https://github.com/vispecta-app/vispecta/issues/265)): a zip with one file per station.
- **GeoTIFF orthophotos** ([#178](https://github.com/vispecta-app/vispecta/issues/178)): opened as pictures
  ([#212](https://github.com/vispecta-app/vispecta/pull/212)), grouped with shared height and opacity
  ([#213](https://github.com/vispecta-app/vispecta/pull/213)) and draped on terrain
  ([#232](https://github.com/vispecta-app/vispecta/pull/232)).
- **Quantity takeoff clipped** to a drawn area or a station range ([#195](https://github.com/vispecta-app/vispecta/issues/195))
  or to the section box in plan ([#266](https://github.com/vispecta-app/vispecta/issues/266)).
- **Coordinate systems** ([#219](https://github.com/vispecta-app/vispecta/issues/219)): overview panel with a quick
  switch in the status bar, 63 more European systems, a country filter
  ([#245](https://github.com/vispecta-app/vispecta/pull/245)), rules for new files by file name
  ([#228](https://github.com/vispecta-app/vispecta/issues/228)), extra display systems and an export system
  ([#229](https://github.com/vispecta-app/vispecta/issues/229)), height system per source
  ([#230](https://github.com/vispecta-app/vispecta/issues/230)), and the overview from *Settings*
  ([#268](https://github.com/vispecta-app/vispecta/issues/268)).
- **Measurements** can be selected in the 3D view and deleted with Delete/Backspace
  ([#215](https://github.com/vispecta-app/vispecta/pull/215)).
- **BCF issues** can be edited after creation, with labels, due date and extra views
  ([#222](https://github.com/vispecta-app/vispecta/pull/222)).
- **Transparency:** *Make opaque* in the context menu ([#242](https://github.com/vispecta-app/vispecta/pull/242)),
  transparency in the Visibility menu ([#269](https://github.com/vispecta-app/vispecta/issues/269)), and a slider for
  DWG/DXF drawings ([#246](https://github.com/vispecta-app/vispecta/pull/246)).
- **Python jobs** show in the corner with a progress bar ([#221](https://github.com/vispecta-app/vispecta/pull/221)).

- **Standard quantity sets** (`Qto_*`) with calculated values ([#435](https://github.com/vispecta-app/vispecta/pull/435)); more detail in the railway sample: buildings, roads, basin, signalling and a construction site with a 4D schedule ([#438](https://github.com/vispecta-app/vispecta/pull/438)). Construction machines in detail and the stormwater basin moved next to the stream with a reed belt, sediment forebay and overflow ([#455](https://github.com/vispecta-app/vispecta/pull/455)). Noise barriers after Banedanmark's standard past the houses, ETCS marker and road sign faces ([#456](https://github.com/vispecta-app/vispecta/pull/456)); ETCS marker post behind the board with an ID plate ([#460](https://github.com/vispecta-app/vispecta/pull/460)); KIT's office building beside Banevej ([#461](https://github.com/vispecta-app/vispecta/pull/461)).
- **Sight check:** the signals of the models (`IfcSignal`) in a list to pick the target from; the first is preselected when nothing is selected ([#457](https://github.com/vispecta-app/vispecta/pull/457)).
- **Base map** ([#468](https://github.com/vispecta-app/vispecta/pull/468), [#472](https://github.com/vispecta-app/vispecta/pull/472)): OpenStreetMap or Sentinel-2, optionally with OpenRailwayMap, under the models or on the terrain, from a new **Map** menu (globe) that also opens the coordinate system overview. **Security:** the page may now contact three tile servers, only on request.
- **PDF drawings** ([#471](https://github.com/vispecta-app/vispecta/pull/471)): placed by GeoPDF, by their coordinate labels, or by scale and two clicked points; saved with the project.
- **Turn and tilt an X, Y or plan section** ([#470](https://github.com/vispecta-app/vispecta/pull/470)).
- **Mass haul diagram** in Cut and fill, with balance points and a cut factor ([#469](https://github.com/vispecta-app/vispecta/pull/469)).

### Changed
- **Menus:** an Export menu ([#308](https://github.com/vispecta-app/vispecta/pull/308)), grouped Tools/Export ([#395](https://github.com/vispecta-app/vispecta/pull/395)) and Alignment ([#288](https://github.com/vispecta-app/vispecta/pull/288)) menus; then one menu per job ([#459](https://github.com/vispecta-app/vispecta/pull/459)): View split into Camera and Appearance, Tools into Checks, Data and Terrain, each command in one menu only, ambient occlusion, shadow and anti-aliasing in Settings, and a ⋯ menu on phones.
- **Renamed** ([#459](https://github.com/vispecta-app/vispecta/pull/459)): Track report → Geometry report (also for roads: no cant column without cant), Plan sheets → Plan extracts, Geotechnical strata → Soil layers in the model.
- **Cant abbreviation** is C (was D) in profiles, the geometry report and 3D labels ([#309](https://github.com/vispecta-app/vispecta/pull/309)).
- **Clicks go through see-through elements** to the opaque one behind ([#399](https://github.com/vispecta-app/vispecta/pull/399)).
- **Alt+letter** no longer runs a single-key shortcut ([#383](https://github.com/vispecta-app/vispecta/pull/383)).
- **Large point clouds** ask how much to keep before loading ([#359](https://github.com/vispecta-app/vispecta/pull/359)).
- **Saved projects rebuild their geometry once** (cache format changed, [#365](https://github.com/vispecta-app/vispecta/pull/365), [#408](https://github.com/vispecta-app/vispecta/pull/408)).
- **Railway sample names** are in English; old Danish names in saved projects or IDS files no longer match ([#419](https://github.com/vispecta-app/vispecta/pull/419)).
- **Base map …** is in the Map menu, and the toolbar shows labels from 1970 px ([#472](https://github.com/vispecta-app/vispecta/pull/472)). The Cut and fill CSV has a last column `mass_haul_m3` ([#469](https://github.com/vispecta-app/vispecta/pull/469)).
- **The default plan section** starts in the middle of the models, not the point cloud ([#418](https://github.com/vispecta-app/vispecta/pull/418)).
- **Unslop pass 4** ([#414](https://github.com/vispecta-app/vispecta/pull/414)), the rest of `main.js` split into `src/app/` modules ([#416](https://github.com/vispecta-app/vispecta/pull/416)), and one STEP
  encoder for all IFC writers ([#411](https://github.com/vispecta-app/vispecta/pull/411)).
- **The project coordinate system bar** is gone from the model browser; use the overview
  ([#271](https://github.com/vispecta-app/vispecta/pull/271)). WGS 84 / UTM is listed under *Worldwide*.
- **Colour TIFFs** open as orthophotos, not height models; large ones are read in bands or from overviews and share
  a pixel budget ([#250](https://github.com/vispecta-app/vispecta/issues/250),
  [#251](https://github.com/vispecta-app/vispecta/issues/251)).
- **Measurements** are collapsed in the measure panel ([#247](https://github.com/vispecta-app/vispecta/pull/247)).
- **Section series pages** are centred on their own cut ([#214](https://github.com/vispecta-app/vispecta/pull/214)).
- **Sets** follow a replaced model and are removed with a removed one ([#254](https://github.com/vispecta-app/vispecta/issues/254)).
- **Height colours** hide an orthophoto draped on the same terrain ([#235](https://github.com/vispecta-app/vispecta/pull/235)).
- **Micro-interactions** for copy, station errors, menus, dialogs and toasts ([#223](https://github.com/vispecta-app/vispecta/issues/223)).
- **Section window** has an Export button and a ⋯ menu for rarely used buttons
  ([#286](https://github.com/vispecta-app/vispecta/pull/286)); the station-row set picker is called *Stations* and
  *Width* shows only with a station section ([#287](https://github.com/vispecta-app/vispecta/pull/287)).
- **Unslop pass 3** ([#248](https://github.com/vispecta-app/vispecta/pull/248)): press feedback, a pencil icon for
  sets, *None* in *Also show in* ([#282](https://github.com/vispecta-app/vispecta/pull/282),
  [#283](https://github.com/vispecta-app/vispecta/pull/283)).
- **Long names** of alignments and coordinate systems show in full ([#261](https://github.com/vispecta-app/vispecta/pull/261),
  [#273](https://github.com/vispecta-app/vispecta/pull/273)).
- **Faster:** station-range quantities ([#249](https://github.com/vispecta-app/vispecta/issues/249)), drawings
  ([#226](https://github.com/vispecta-app/vispecta/issues/226)) and wheel zoom over empty space
  ([#227](https://github.com/vispecta-app/vispecta/issues/227)).

- **DXF texts** are sized at the chosen scale ([#439](https://github.com/vispecta-app/vispecta/pull/439)); a **long press** on touch opens the context menu ([#441](https://github.com/vispecta-app/vispecta/pull/441)).
- **Quantity takeoff** sums lengths, areas and volumes in m, m², m³ ([#449](https://github.com/vispecta-app/vispecta/pull/449)); **copy property set** converts them to the target model's units ([#447](https://github.com/vispecta-app/vispecta/pull/447)).
- **Rule tables:** a rule without *Kind* keeps the existing property's type ([#450](https://github.com/vispecta-app/vispecta/pull/450)); bad values named by row, decimal commas match ([#445](https://github.com/vispecta-app/vispecta/pull/445)).

### Fixed
- Elements on `IfcLinearPlacement` along a vertical profile were drawn metres too high ([#408](https://github.com/vispecta-app/vispecta/pull/408)).
- Toolbar menus were clipped on iPhone/Safari ([#303](https://github.com/vispecta-app/vispecta/pull/303)).
- Closing a project left its notes and results; 4D did not give back the user's colours ([#409](https://github.com/vispecta-app/vispecta/pull/409)).
- The property CSV lacked the element's own property sets ([#405](https://github.com/vispecta-app/vispecta/pull/405)).
- IDS checks, merge, split and scripts failed when the opened file had changed on disk; the model in memory is used
  ([#220](https://github.com/vispecta-app/vispecta/pull/220)).
- GeoTIFF PixelIsPoint rasters were half a pixel off ([#253](https://github.com/vispecta-app/vispecta/issues/253)).
- The 3D cut did not follow warped or raised models ([#225](https://github.com/vispecta-app/vispecta/issues/225)).
- A set's own CSV reported its header as a bad line ([#252](https://github.com/vispecta-app/vispecta/issues/252)).
- A freehand line only showed after the mouse was released ([#272](https://github.com/vispecta-app/vispecta/pull/272)).
- An updated sample model only showed one visit late: the offline cache now checks it with the server first ([#433](https://github.com/vispecta-app/vispecta/pull/433)).
- Undoing an edit of a number that came from the file (e.g. a length in a property set) failed and left the new value ([#436](https://github.com/vispecta-app/vispecta/pull/436)).
- Drawings, profiles and DXF export ([#439](https://github.com/vispecta-app/vispecta/pull/439)); large models in the 3D view ([#440](https://github.com/vispecta-app/vispecta/pull/440)); phone and touch ([#441](https://github.com/vispecta-app/vispecta/pull/441)).
- Projects, the property index, Excel CSV encoding, BCF snapshots and comments, units in standard property sets, saved clash results and COBie enumerations ([#442](https://github.com/vispecta-app/vispecta/pull/442), [#443](https://github.com/vispecta-app/vispecta/pull/443), [#444](https://github.com/vispecta-app/vispecta/pull/444), [#446](https://github.com/vispecta-app/vispecta/pull/446), [#448](https://github.com/vispecta-app/vispecta/pull/448), [#451](https://github.com/vispecta-app/vispecta/pull/451), [#452](https://github.com/vispecta-app/vispecta/pull/452)).
- A save asked for while another ran was put off, so a change could be lost on closing the tab ([#454](https://github.com/vispecta-app/vispecta/pull/454)).
- The annotation band of a cross-section drawing sat under the deepest soil layer; soil layers now stop 2 m under the rest ([#463](https://github.com/vispecta-app/vispecta/pull/463)).

## 2026.12.02 – 14.12.2026

### Added
- **LandXML alignments** ([#174](https://github.com/vispecta-app/vispecta/issues/174)): a dropped LandXML 1.2 file
  with `<Alignments>` is converted in the browser to an IFC 4.3 `IfcAlignment` model (lines, arcs, clothoids,
  vertical profile, station equations and rail cant), placed through the models' map conversion and downloadable
  as `.ifc`. Unsupported parts (road superelevation, PI-only alignments, other spiral types …) are listed on import.
- **Plan outline as DXF** ([#182](https://github.com/vispecta-app/vispecta/pull/182)): *Section ▸ Plan outline as
  DXF* exports the footprint of the selected or visible elements as closed polylines on layer `OUTLINE`, in map
  coordinates. New dependency: `clipper-lib` (Boost Software License).
- **Keyboard access to the model tree** ([#199](https://github.com/vispecta-app/vispecta/issues/199)): the Structure
  tree, its search results and the Classes list follow the WAI-ARIA tree pattern; the context menu takes the focus.
- **Setting for single-key shortcuts** ([#205](https://github.com/vispecta-app/vispecta/issues/205)) in *Settings →
  View*, on by default.
- **Home button** next to Undo opens *My projects* ([#172](https://github.com/vispecta-app/vispecta/pull/172)).
- **Python example: move the base point** ([#211](https://github.com/vispecta-app/vispecta/pull/211)): shifts a
  model by an offset in metres (e.g. from 0,0,0 to 3000000,6000000,0) through its top placements, in the model's
  own length unit, and opens the result as a new model.

### Changed
- **Chainage jumps** ([#160](https://github.com/vispecta-app/vispecta/issues/160)): stations follow every km mark
  on the axis, not only the first. Jumps are reported from 1 cm as a note; measure "Δ station" is the distance
  along the alignment.
- **A LandXML file with alignments and no surface** opens as an alignment model instead of failing as a terrain.
- **One CSV helper for all exports** ([#154](https://github.com/vispecta-app/vispecta/issues/154)): text is quoted
  only where needed; text starting with `=`, `+` or `@` gets a leading `'` (**security**: no formulas in Excel).
- **Offline cache:** the service worker caches every built asset at install (about 20 MB), so the app works
  offline right after a deploy.
- **Large models** (over 6 MB) are fingerprinted over every byte; their geometry cache is rebuilt once.
- **Local dates** in drawings, reports and file names; **decimal file sizes** on model cards.
- **Clash runs** keep the other mode's results; a clash is resolved only when the run tested both elements
  ([#187](https://github.com/vispecta-app/vispecta/issues/187)).
- **The sight check** refuses an alignment without heights ([#190](https://github.com/vispecta-app/vispecta/issues/190)).
- **Accessibility** ([#200](https://github.com/vispecta-app/vispecta/issues/200)–[#204](https://github.com/vispecta-app/vispecta/issues/204)):
  named show/hide buttons, a stronger focus ring and field borders, toasts in live regions and stacked, named
  dialogs, labelled fields. The tree's eye buttons are no longer tab stops of their own.
- **Interface:** toolbar icon-only below 1500 px and fitting at 1280 px, own icon set instead of emoji and glyphs,
  one type scale, tabular figures only in number columns, no glow on the about page, press feedback, better
  dark-theme contrast ([#169](https://github.com/vispecta-app/vispecta/pull/169),
  [#171](https://github.com/vispecta-app/vispecta/pull/171), [#173](https://github.com/vispecta-app/vispecta/pull/173),
  [#184](https://github.com/vispecta-app/vispecta/pull/184)).
- **Camera flights** stop when the user drags or scrolls ([#170](https://github.com/vispecta-app/vispecta/pull/170)).
- **The start screen and Open tooltip** list every loadable file type; the start screen picker accepts DWG/DXF
  ([#181](https://github.com/vispecta-app/vispecta/pull/181)).

### Fixed
- A second same-size edit of a large model was not saved ([#185](https://github.com/vispecta-app/vispecta/pull/185)).
- LandXML in feet without `gauge` gave cant about three times too steep.
- Long text/PLY point clouds lost most points beyond the first rows' extent
  ([#186](https://github.com/vispecta-app/vispecta/issues/186)).
- Mirrored DWG/DXF entities (OCS) were drawn in the wrong place ([#188](https://github.com/vispecta-app/vispecta/issues/188)).
- Point-cloud CSV with decimal commas ([#189](https://github.com/vispecta-app/vispecta/issues/189)), turn side in the
  track report ([#191](https://github.com/vispecta-app/vispecta/issues/191)), æ/ø/å in DXF titles
  ([#192](https://github.com/vispecta-app/vispecta/issues/192)), ASCII PLY float colours
  ([#193](https://github.com/vispecta-app/vispecta/issues/193)).
- **Security (denial of service):** DWG/DXF arcs with huge angles ([#196](https://github.com/vispecta-app/vispecta/issues/196)),
  looping COPC hierarchies ([#197](https://github.com/vispecta-app/vispecta/issues/197)) and the IFC main-thread
  fallback after a worker error ([#198](https://github.com/vispecta-app/vispecta/issues/198)) could hang the page.

## 2026.12.01 – 10.12.2026

### Added
- **Terrain from a height model or a survey, and earthworks** ([#92](https://github.com/vispecta-app/vispecta/issues/92)):
  - **Height models as GeoTIFF**, e.g. DHM/Terræn: drop a `.tif` and it opens as a terrain, cut to the models and
    placed in map coordinates.
  - **A ground filter for point clouds without classes:** a morphological filter removes trees, buildings and
    vehicles before triangulation. It is the default when the cloud has no ground class.
  - **Contours:** choose *Auto* or an interval (0.25 – 5 m) on the terrain's card. Every 5th contour is thicker.
    They show in 3D and in plan drawings, with the height on the thick ones (PDF, SVG, DXF layer `CONTOURS`).
  - **Cut and fill:** the terrain against the top of chosen models (by default the embankment), on a grid along
    an alignment. The result has key figures, a table per station range, a CSV and a difference map in 3D (red:
    cut, blue: fill).
  - **LandXML export** of a terrain (*Download LandXML* on its card).
- **Very large point clouds as COPC** ([#52](https://github.com/vispecta-app/vispecta/issues/52)): a cloud-optimised
  LAZ is read piece by piece, never whole. The parts the view needs are loaded (more detail close up, within the
  point budget), and the rest is dropped again. Sections and longitudinal profiles load the points along them at
  full density.
- **E57 point clouds** ([#52](https://github.com/vispecta-app/vispecta/issues/52)) from terrestrial scanners: all scan
  positions, placed with their poses. Cartesian or spherical coordinates, intensity and colour are read.
- **Depth shading (EDL)** for point clouds ([#52](https://github.com/vispecta-app/vispecta/issues/52)), switched on the
  cloud's card.
- **Point clouds in projects and workspaces** ([#52](https://github.com/vispecta-app/vispecta/issues/52)):
  - clouds up to 300 MB are stored with the project;
  - larger ones are kept as a reference, and Chrome/Edge open them again from where they are;
  - their settings are saved too.
- **Project coordinate system** ([#107](https://github.com/vispecta-app/vispecta/issues/107)), chosen at the top of
  the model browser:
  - models, point clouds, GeoTIFF and LandXML in another system are converted into it on the fly;
  - the system is read from the files (IFC `IfcProjectedCRS`, LAS WKT/GeoKeys, E57, GeoTIFF, LandXML) or chosen
    on the card;
  - built in: Denmark (UTM 32N/33N, DKTM1–4, Kp2000) and Germany (Gauss-Krüger, DB_REF), and any other EPSG code
    can be looked up;
  - heights are not converted.
- **Accessibility** ([#62](https://github.com/vispecta-app/vispecta/issues/62)):
  - menus and tabs have ARIA roles and states and work with the arrow keys, Home, End and Esc;
  - the 3D view, symbol-only buttons and fields without a label have names;
  - text and buttons reach 4.5:1, and click targets are at least 24 px;
  - on phones a fade shows that the toolbar scrolls.
- **Checks on every pull request** ([#57](https://github.com/vispecta-app/vispecta/issues/57)):
  - ESLint, the build, and a smoke test in headless Chromium that fails on any page or console error;
  - it covers the samples, sections, drawings, point clouds, COPC/E57, terrain, coordinate systems, projects
    and IDS filters;
  - axe-core checks accessibility;
  - `npm run test` runs the same locally.
- **Clash detection** ([#144](https://github.com/vispecta-app/vispecta/pull/144),
  [#145](https://github.com/vispecta-app/vispecta/pull/145)), in *Tools*:
  - **Set A against set B.** A set is models with their classes, or the current selection. In the dialog the
    models are listed under the model browser's groups, and a group can be ticked as a whole.
  - **Hard** (elements that intersect or lie inside each other, with the depth) and **clearance** (closer than a
    buffer, with the distance). Hidden elements are not tested.
  - **Status** New, Active, Reviewed, Approved and Resolved. A rerun keeps the status of a clash found again, and
    one no longer found becomes Resolved. Results and status are saved in the project.
  - **A panel beside the 3D view:** clashes grouped by element, filtered by status; *Show* (A red, B blue),
    a station section or a vertical section at the clash, and a revision cloud round it. *Clouds* makes one for
    every clash shown, and the job can be cancelled.
  - **Reports:** a PDF with one page per clash and its cross section, Excel, CSV and BCF issues.
- **Distance between objects** ([#128](https://github.com/vispecta-app/vispecta/issues/128)), *Measure → Objects*:
  the shortest distance between the geometry of two elements (0 when they touch) and centre to centre.
- **Save a part as IFC** ([#129](https://github.com/vispecta-app/vispecta/issues/129)), *Tools*: the chosen or
  visible elements are written as a new IFC file per model, with their parts and openings, the spatial structure,
  placement, geometry, property sets, types, materials, classifications, styles and layers. Entity numbers and
  GlobalIds are kept.
- **Annotate and markup** ([#130](https://github.com/vispecta-app/vispecta/issues/130),
  [#132](https://github.com/vispecta-app/vispecta/pull/132), [#133](https://github.com/vispecta-app/vispecta/pull/133)),
  a pencil in the toolbar (`N`):
  - notes and arrows in the 3D view, drawn in WebGL so they are in screenshots and BCF snapshots;
  - **revision clouds** with a text box, **rectangles**, **ellipses** and **freehand lines**, in three line widths,
    each with an optional text. They lie in a plane across the view, at the depth where the drag began;
  - they can be moved by dragging their outline or text, and are saved in projects and saved views;
  - **BCF round trip:** the annotations of every viewpoint are written to `viewpoint-<guid>.vispecta.json` in the
    BCF file, and come back exactly. Their texts are added as a comment. BCF from other programs: lines that join
    become one freehand line, and a single line becomes an arrow;
  - **issue report:** *Issues → Report* makes a zip with `report.md` (Markdown, pictures in `images/`) and a
    `report.html` that can be printed as PDF. Per issue: status, priority, assignee, labels, location (station and
    distance from the nearest alignment), elements, annotation texts, screenshots and comments.
- **DWG and DXF drawings as 2D base maps** ([#135](https://github.com/vispecta-app/vispecta/issues/135),
  [#143](https://github.com/vispecta-app/vispecta/pull/143)):
  - read with LibreDWG (WebAssembly, in a worker, fetched only when a drawing is opened): layers with their colour,
    texts, arcs, circles, ellipses, polylines with bulges, splines and blocks. Hatches, images and 3D solids are not
    drawn;
  - placed in map coordinates or in the models' own, whichever lands nearer the models; a layer list, unit and
    height on the card;
  - **measuring snaps** to corners and lines of visible drawings;
  - **drawings are saved in projects** with their unit, height, layers and visibility.
- **Sight check for signals and signs** ([#136](https://github.com/vispecta-app/vispecta/issues/136)), *Alignment*
  menu: rays from the driver's eye towards five points on the target, every few metres along the approach. The
  result is the uninterrupted sight against a requirement, a strip in green, orange and red, a list of what blocks
  the view with distances and stations, sight lines in 3D, CSV and a BCF issue with the camera at the driver's eye.
  It is not yet checked by a railway engineer.
- **Track parameters and track report** ([#137](https://github.com/vispecta-app/vispecta/issues/137),
  [#143](https://github.com/vispecta-app/vispecta/pull/143)), *Alignment* menu: labels in 3D where radius, gradient
  and cant change, and a report with the horizontal and vertical elements (radius, direction, clothoid parameter A,
  gradient, Rv), cant, and a station list with E/N, height, radius, gradient and cant. Export as Excel, CSV (the
  language's decimal sign) or PDF. **Optional limits** (minimum radius, transition length, Rv, maximum gradient and
  cant) add a check column and mark the rows. It is not yet checked by a railway engineer.
- **More measuring tools** ([#139](https://github.com/vispecta-app/vispecta/issues/139),
  [#140](https://github.com/vispecta-app/vispecta/pull/140)): angle (3D and in plan), area (3D, in plan, with the
  perimeter) and element (volume, surface and size). Gradients also show in ‰, 1:n and degrees. A perpendicular
  snap from the last point to an edge (the foot point). Measuring snaps to the corners of a cut and onto the cut
  face.
- **Quick quality check** ([#138](https://github.com/vispecta-app/vispecta/issues/138)), *Tools*, a supplement to
  IDS: GlobalId missing, invalid or used twice (also across files), duplicates, outside the spatial structure,
  without a name, almost no geometry, far from the rest, empty entries in the structure, proxies, not georeferenced
  and a length unit that is not metres. Per check: a list of elements (select and zoom), a BCF issue and CSV.
- **Settings (⚙)** in the toolbar: what is set once is in one place – station format and interval, section outline
  and hatching, measuring unit and spot labels, language, theme, view cube, depth shading and the point budget of
  point clouds. The Alignment menu, the Sections panel and the Measure panel have a ⚙ that opens their part.
- **Five more languages:** Swedish, Norwegian (bokmål), Dutch, French and Spanish, so the app, the about page and
  its 3D view are in nine languages with Hindi. Each language is a file of its own, fetched only when chosen.
- **Model groups by drag and drop:** a grip on every model card, a drop zone "Drop here to make a new group", and
  touch and pen support.
- **Copy a property set** to other objects ([#123](https://github.com/vispecta-app/vispecta/pull/123)): in edit mode,
  from one object to the project, a site, other spatial elements or the selection, also in another model. A set of
  the same name on a target is filled in; standard `Pset_`/`Qto_` sets copied to another class are flagged.
- **Filters tab:** the selection bar (count, Hide, Show, Isolate, Show all, opacity) and a labelled *Clear* button in
  every selection bar.
- **The section window's key plan** shows the visible models from above, not just their boxes.
- **The about page** has a live 3D hero: the double-track sample cut along the track, with the cross section drawn
  beside it ([#122](https://github.com/vispecta-app/vispecta/pull/122)).

### Changed
- **The page stays responsive with large models:**
  - **IFC geometry is built in a worker** ([#58](https://github.com/vispecta-app/vispecta/issues/58)). On the
    Chesapeake sample (26 MB), the page was blocked for 2.1 s in 13 long tasks; it is now 1.0 s in 2.
  - **Long models draw only what is in view** ([#60](https://github.com/vispecta-app/vispecta/issues/60)). A model
    longer than 400 m is split in plan into cells. Close up on the 31 km Chesapeake corridor, 72 % fewer
    triangles are drawn.
  - **Filters start without freezing the page** ([#61](https://github.com/vispecta-app/vispecta/issues/61)). On
    Chesapeake, the index took 4.6 s with a 2.2 s freeze. It now takes 1.6 s without one, and 0.15 s the next
    time, because the index is kept in the browser.
  - **Autosave no longer stutters:** the project's picture is taken at most once a minute, and never while the
    page is hidden or closing.
  - **Colours and selection no longer send the model to the graphics card again.** A filter colour sent 16.8 MB
    for Chesapeake's 13.5 MB of vertices, now 4.1 MB; a selection 0.57 MB, now nothing. While a filter colour is
    dragged, it is applied at most once a frame.
  - **The picking index is built in the worker** with the geometry, and kept in the browser with it: the main
    thread needs 1–2 ms for it instead of 106–170 ms (Chesapeake), seconds for the largest models.
  - **The start screen loads 1.5 MB of JavaScript instead of 4.9 MB:** the IFC library (web-ifc) is loaded with
    the first model.
  - **An idle view is not drawn again** (it was, twice a second, as a safety net): no GPU time while nothing
    changes.
  - **Less graphics memory for depth shading (EDL):** a third less while it is on, none while it is off.
- **Content Security Policy and a bounded offline cache** ([#64](https://github.com/vispecta-app/vispecta/issues/64)):
  - the pages load only from the site itself, and contact no other server than the GitHub API (update check)
    and epsg.io (a looked-up coordinate system);
  - the sample models and the Python runtime are cached apart from the app, only once used, and under 250 MB.
- **Files from others are checked more strictly:**
  - a BCF file unpacks only its BCF entries, within limits (a "zip bomb" cannot freeze the page);
  - a workspace file gives only well-formed views and issues, and its pictures must be images;
  - drawing presets set only the drawing dialog's fields, and coordinate system definitions are checked;
  - an override of where the Python runtime comes from (an intranet mirror) must be https: or the site itself,
    and the About dialog says when one is used.
- **Layout:**
  - **Floating panels can be moved** by their header: sections, measure, drive, compare and IDS. Positions are
    remembered, and a double-click puts a panel back.
  - **The view cube replaces the X/Y/Z axis cross** ([#95](https://github.com/vispecta-app/vispecta/issues/95)). It
    stays in the top right corner, and the measure panel opens under it.
  - **The cut and fill dialog and the drawing dialog** ([#96](https://github.com/vispecta-app/vispecta/issues/96))
    are laid out in two columns.
  - **Larger fold arrows** in the model browser.
- **The installed app is called just "Vispecta".**
- **The Chesapeake Bay Bridge-Tunnel sample is hidden** on the start screen
  ([#95](https://github.com/vispecta-app/vispecta/issues/95)).
- **The about page:**
  - the clips of a cut sliding along the track and of the section window now come from the double-track sample;
  - it has new sections on terrain and earthworks and on point clouds and coordinate systems.
- **Code:**
  - `main.js` is split into modules in `src/app/` ([#63](https://github.com/vispecta-app/vispecta/issues/63));
  - CHANGELOG is written per release.
- **Smoother navigation** ([#126](https://github.com/vispecta-app/vispecta/pull/126)). The view was drawn without end
  at rest: damping left the camera moving by billionths of a metre, so the whole model was drawn 60–120 times a
  second and the next movement lagged. A camera now counts as moved only by more than 1e-5 of its distance to the
  target; at rest, 0 frames in 3 s instead of 14–17. **Changed behaviour:** at most about 60 frames a second, also
  on 120 Hz screens.
- **Changed behaviour: *Show planes* is off by default.** Section planes as see-through sheets and the section box
  wireframe show only when *Show planes* is ticked in the settings. The plane pointed at in the list is still shown,
  and the section window's plane is no longer shown when planes are off.
- **Changed behaviour: projects also save drawings.** DWG/DXF drawings no longer have to be opened again.
- **Changed behaviour: saved views and BCF issues made now keep the annotations.** Opening such a view replaces the
  current annotations, also with none. Older views leave them alone. An imported BCF with `Lines` makes arrows.
  A BCF export has an extra file and a generated comment per viewpoint.
- **Changed behaviour: while a shape tool is selected,** the left mouse button draws instead of panning (right
  button turns). Arrows are thicker. Clicking the active annotation tool again switches it off.
- **Changed behaviour: `.dwg` and `.dxf` files open** (also by drag and drop). They used to give "unknown file".
- **Changed behaviour: Swedish and Norwegian browsers** get their own language on the about page (before: Danish);
  `nn` and `no` show bokmål. The decimal comma in drawings and storey heights follows every language that writes
  one, not only Danish and German. `setLang()` is now `async`.
- **Changed behaviour: CSV files have the decimal sign of the app language** (properties, cut and fill, corridor,
  clashes, sight). Scripts that read these files may need a change. In the property CSV, measured values are
  numbers with the unit in the column name (e.g. `Hoejde (m)`), not text like `12.5 m`.
- **Changed behaviour: the same project in two tabs.** The second tab does not save, and says so. Close the first
  tab and open the project again to take over.
- **Changed behaviour: *Save visible as IFC*** writes hidden terrain and spaces without geometry where the spatial
  structure needs them.
- **Changed behaviour: the corridor search** lists more elements (long ones without a vertex in the band) and is
  slower: 3.8 s instead of 1.6 s for 1 million triangles close to the track.
- **Changed behaviour: the Measure panel** has seven tools in two even rows. Esc ends an area measurement with at
  least 3 points. A transition curve is labelled with its length in 3D, and the track report leaves its radius
  columns empty.
- **Changed behaviour: the Alignment menu** has Track parameters, Track report and Sight check;
  the *Tools* menu has Clash detection, Quick quality check and Save part as IFC. The station format and other
  one-off settings moved to *Settings* (⚙).
- **The language select is 20 px wider.** Status colours come from one set of tokens, and green status text passes
  contrast on white (5.3:1).
- **Code:** a new dependency, `@mlightcad/libredwg-web` 0.9.4 (GPL-3.0, combinable with AGPL-3.0; `npm audit`: 0
  vulnerabilities). `CLAUDE.md` describes the rules, commands and code map.
- **SECURITY:** DWG and DXF files are parsed in a worker with limits (3 million line segments, 5,000 texts, blocks
  8 levels deep, arrays 100×100) and their texts are never inserted as HTML. Annotations and clashes from project, view, workspace or BCF files are validated (kinds, counts, finite numbers,
  colours, text lengths). A `.vispecta.json` in a BCF file is read only when its name fits and it is at most 5 MB.
  The issue report escapes all text (issues can come from imported BCF files), and XLSX and CSV output escapes text.
  BCF `Lines` are written only as numbers. The language file is chosen from a fixed list.

### Fixed
- **SECURITY: saved views stay with their project** ([#148](https://github.com/vispecta-app/vispecta/issues/148)). They could follow along into another project and
  its workspace file after a reload, with their pictures.
- **Merge with "Replace the source models" no longer loses edits** ([#149](https://github.com/vispecta-app/vispecta/issues/149)). The merged model is opened first; if
  that fails, the sources stay in the view and the merged file is downloaded.
- **Python never runs a script against another model after a failed load** ([#150](https://github.com/vispecta-app/vispecta/issues/150)).
- **Jumps in the kilometre stationing are warned about** ([#151](https://github.com/vispecta-app/vispecta/issues/151)): a km mark that differs by more than 1 m from the
  computed station gives a message and a ⚠ on the alignment. Stations are computed as before.
- **The track report says when its station list is cut** at 20,000 rows ([#152](https://github.com/vispecta-app/vispecta/issues/152)), in the dialog, CSV, Excel and PDF.
- **Old copies of edited models are deleted from the browser storage** ([#153](https://github.com/vispecta-app/vispecta/issues/153)) after each save, unless a project
  still uses them.
- **Ctrl/Cmd + a letter is left to the browser** ([#155](https://github.com/vispecta-app/vispecta/issues/155)): Ctrl+H no longer hides the selection, Ctrl+F no longer
  zooms.
- **Menus could be hidden behind the 3D view** ([#162](https://github.com/vispecta-app/vispecta/issues/162)) when the toolbar scrolled (1280 px wide and narrower).
- **The IDS result icons have enough contrast** in the dark and colour-blind themes.
- **Cross sections show the axes of all alignments they cross**, not only the one they follow (e.g. both tracks of
  a double-track line). Each axis is named with its alignment and station.
- **Top of rail is annotated in cross sections:** the rail head is always a point, with its offset and height.
- **Alignments with a placement of their own** ([#107](https://github.com/vispecta-app/vispecta/issues/107)): the
  `ObjectPlacement` of an `IfcAlignment` was ignored, so such an alignment was drawn in the wrong place.
- **A point cloud could be missing when a project was opened again** if the project had been saved while the cloud
  was still being stored.
- **Closing a project resets its coordinate system.**
- **The popped-out section window had no fonts.**
- **Station labels in 3D** have dark text on the orange (7.4:1).
- **The welcome screen on phones:**
  - the view cube no longer covers the heading;
  - the sample buttons no longer run off the screen.
- **A model converted vertex by vertex into the project's coordinate system** (#107) was converted a second time
  when the project was opened again: the browser kept the converted positions instead of the ones in the file.
- **A file that fails to load** no longer keeps its memory in the IFC library until the page is reloaded.
- **A COPC cloud no longer waits for ever** when its worker stops (e.g. out of memory).
- **A click right after a coordinate conversion** could select in the wrong place.
- **Data loss in projects** ([#147](https://github.com/vispecta-app/vispecta/pull/147)): with a full disk, a project
  that could not store an edited model pointed at a file that did not exist; it now keeps the last stored file.
  Switching or closing a project during an autosave waits for the save. Two tabs with the same project no longer
  overwrite each other.
- **Stationing:** a km mark more than 1 m beside the axis no longer shifts the stationing.
- **Save part as IFC** with the visible elements leaves the hidden ones out.
- **The corridor search** finds long elements (pipes, cables, rails) that have no vertex inside the band, and an
  element that crosses the band with both ends far away is `crosses`, not `inside`
  ([#163](https://github.com/vispecta-app/vispecta/pull/163)). A triangle is tested only against the path segments
  of the cells it covers.
- **CSV numbers** use the decimal sign of the app language, and measured property values are numbers, so Excel
  reads them as numbers.
- **BCF import** takes in new comments and views on known issues, and their fields when the file is newer. A comment
  without a Guid is no longer added again on every import.
- **Hangs and crashes** ([#146](https://github.com/vispecta-app/vispecta/pull/146)): BCF export with a viewpoint
  without a camera, very tall point clouds, huge nested CAD blocks, and Backspace on the last Measure point.
- **Annotations on high-resolution screens** (Retina) were drawn twice as large and clipped. Before the BCF round
  trip, a cloud came back as about 170 arrows.
- **The scroll wheel zooms the section window** and floating panels again, not the 3D view behind them.
- **Measuring** snaps to the drawing corner nearest in pixels; before, far corners along the line of sight won.
- **The menus open above the view cube.** The Danish name for the view cube is "Navigationsterning".
- **Green status text** (IDS rows, sight check, quality check) was 2.7:1 on white in the light theme.

## v0.0.4 – 18.11.2026

### Changed
- **Terrain opens in a calm green.** Height colours are now a choice on the terrain's card:
  off (terrain green), blue – red, or green – brown – white. The choice is saved in projects, and
  terrains made in Vispecta are written in green too.
  ([#90](https://github.com/vispecta-app/vispecta/issues/90))
- **Dialogs close with ✕ in the top right corner** (or Esc) – no more Cancel / Close buttons.
- **A new cross section at a station opens the section window in the app**, next to the 3D view.
  Plan, X/Y and face sections just cut the model. The setting *Sections in a window of their own*
  is gone (it opened every new section as a separate browser window); ⧉ in the section window
  still pops it out.
- **Offset lines and corridor:** separate fields for *Left* and *Right* of the alignment (more
  than one distance per side with `;`), a wider dialog, and the stations fit their fields.
- **Faster sections: cut faces are computed once, not drawn in every frame.** The coloured cut
  faces (stencil caps) drew every model mesh two more times per plane in every frame, which made
  large models slow with a section. They are replaced by hatched faces in a light, neutral tone
  with the yellow outline, computed together with the outline when a plane stops moving.
  *Colour cut faces* is gone; *Hatch cut faces* turns the faces on and off.
- **Edit** is no longer in the toolbar; it stays in the properties panel (and the `E` key).

### Fixed
- **Stations just below a full km showed as `12+1000.000`.** They are rounded first, so they show as `13+000.000`.
- **Break points could be placed on a line under the outline** (e.g. on the terrain under an
  embankment) where a short segment lay above two crossing lines.
- **Cross sections in curves sat up to 11 cm off the axis.** web-ifc tessellates circular arcs
  with chords of tens of metres; the horizontal alignment is now computed from its design
  parameters (lines, arcs, clothoids) to within about 1 mm.
  ([#79](https://github.com/vispecta-app/vispecta/issues/79))
- **DXF texts with ‰, æ, ø, å or · showed `?`.** They are written as `\U+XXXX`, which CAD
  programs read.
- **Saved drawing options stopped loading at the first number field.** All options load again,
  also at start, so the section window shows the points as set up before.
- **The section box could not be seen.** It is now drawn as a wireframe, also where it doesn't
  cut anything yet.

### Added
- **Several alignments in a model: on/off and alias per alignment.** The model's card lists its
  alignments with their stationing; each can be switched on or off, renamed with an alias and zoomed
  to. The alias is shown wherever an alignment is chosen; hidden ones are marked there. Parallel
  alignments put their station labels on their outer sides. Saved in projects, undo covers it.
  ([#89](https://github.com/vispecta-app/vispecta/issues/89))
- **New sample: a double-track railway after Banedanmark norms.** *Double-track railway with a
  bridge* on the start screen opens a fictitious 1 km line (12+000–13+000) for 180 km/h, one IFC 4.3
  file per discipline in three groups:
  - alignment;
  - track: 60E1, S99 sleepers, welds and km marks;
  - earthworks with transition wedges and topsoil, and drainage with ditches, wells and outlets;
  - a 20 m bridge with stairs and handrails, the overhead contact line (Sicat SX) and cables;
  - terrain and landscape.

  It comes with a survey point cloud (LAZ in UTM coordinates), about 5 MB to download, and is made
  with `scripts/samples/make_double_track_railway.py`. Samples can now include point clouds. A model
  counts as a terrain (coloured by height) only when all its geographic elements are of the type
  TERRAIN, so trees keep their colours.
- **Terrain (TIN) from point clouds and LandXML.** *Terrain (TIN)…* on a point cloud's card builds
  a terrain surface from the ground points (class 2), or from the lowest point per grid cell when
  the file has no classes (a simple ground filter). The points are thinned on a grid in plan
  (default 1 m), triangulated, and triangles with longer edges than a limit are dropped, so there
  are holes where there is no data. A LandXML surface (`.xml`, TIN with points and faces) opens as
  a terrain too, in map coordinates or in those of the models. The terrain is an IFC model of its
  own (IfcGeographicElement TERRAIN with an IfcTriangulatedFaceSet, and the models'
  IfcMapConversion): coloured by height, a terrain line in sections, drawings (DXF layer
  `IFCGEOGRAPHICELEMENT`) and longitudinal profiles, saved in projects and downloaded with
  *Download IFC*. Built in a worker: 440 000 points in about 4 s.
  ([#45](https://github.com/vispecta-app/vispecta/issues/45))
- **View cube** in the top right corner of the 3D view, as in CAD programs. Click a face, edge or
  corner to look from there (the camera turns around the same point at the same distance), drag
  the cube to orbit, ↶ ↷ turn the view 90° about the vertical, ⌂ goes back to the 3D view of
  everything. The compass ring shows north (IFC +Y); its letters look from that side. Works with
  the orthographic camera and in the dark theme; *View → View cube* turns it off (remembered).
  ([#84](https://github.com/vispecta-app/vispecta/issues/84))
- **Drawing presets and a sheet view in the section window** (#51). The drawing dialog has
  presets at the top: two built-in ones (*Rail cross section A3 1:100* and *Overview*) and your
  own, saved with all drawing, annotation and label settings, the excluded classes and the
  section width. They are kept in the browser and in the project, and can be exported and
  imported as `*.vispecta-preset.json` to share with colleagues. 📄 in the section window shows
  the section as the sheet it will be exported as (paper, scale, title block, annotation,
  hatching) – it follows the stations and every change in the drawing dialog. Zoom with the
  wheel, pan by dragging, double-click to fit.
- **Cross-section drawings: layout, styles and hatching.** Hatched cut faces in PDF, SVG and DXF
  (DXF: a layer `<CLASS>_HATCH` per class); line weight thin / normal / thick; the band under or
  over the section; text size 80–150 %; labels that would overlap are spread out with kinked
  leaders instead of being left out; a dimension chain between the annotated points (or overall);
  DXF layers ANNOTATION_BAND, ANNOTATION_POINTS, ANNOTATION_SLOPES and DIMENSIONS with their own
  colours, and the DXF annotation sized for the same scale as the PDF.
  ([#50](https://github.com/vispecta-app/vispecta/issues/50))
- **Undo and redo.** Ctrl+Z (Cmd+Z) and ↶ in the toolbar undo the last change – hiding,
  isolating, colours, models switched off, sections added, moved or removed, measurements, drawn
  lines, the corridor; Ctrl+Y / Ctrl+Shift+Z and ↷ redo it. A message says what was undone. The
  camera is not part of it, and opening or removing a model starts the history again.
  ([#67](https://github.com/vispecta-app/vispecta/issues/67))
- **Label content and number format of the annotation.** Under *Label content and number
  format* in the drawing dialog: rows offset / height / distance to the next point; zero of the
  offsets (alignment axis, left edge or a chosen offset, e.g. the track centre) and of the heights
  (absolute, the alignment's height or a chosen level, e.g. top of rail); per value decimals, m or
  mm, text before/after (e.g. `K=`) and + for positive offsets; decimal sign; slopes in %, ‰, 1:n
  or auto, and not below a threshold. The section window shows the same texts.
  ([#49](https://github.com/vispecta-app/vispecta/issues/49))
- **Choose the annotated points of a cross section.** In the section window (⌖), click a point to
  remove it, or click an outline to add one (on a corner when one is near, else on the edge); ↺
  puts the computed points back. The choice is kept per station – also on that page of a series –
  and in the project. In the drawing dialog: *Outline* top / bottom / all, *Min. bend* (°) and
  *Min. distance* (m). ([#48](https://github.com/vispecta-app/vispecta/issues/48))
- **Drawn lines in the model browser:** show/hide, rename, zoom to, edit the points and remove a
  line you have drawn. Editing: drag a point (snaps to the model), **+** adds one, right-click
  removes one, ✓ keeps / ✕ undoes. Cross sections and the corridor on the line follow.
  ([#74](https://github.com/vispecta-app/vispecta/issues/74))
- **Outline along the cut faces in 3D.** Every face a section plane, section box or station
  section cuts gets a thick line along its edge – yellow by default, or black, the object colour
  or off (*Outline* in the Sections panel). It is computed when a plane stops moving, so orbiting
  stays as fast as before. ([#68](https://github.com/vispecta-app/vispecta/issues/68))
- **Turn off the 3D cut of a station section, keep the section.** ✂ in the Sections panel and in
  the section window: the whole model is shown again, while the section window, the drawings and
  the section marks A–A keep working. Saved views remember it.
  ([#39](https://github.com/vispecta-app/vispecta/issues/39))
- **Width of cross sections.** *Width* left | right of the alignment in the Sections panel limits
  station sections in the section window, drawings and series; the cut faces are cut cleanly at
  the limit, and the plane and the marks A–A in 3D show the width.
  ([#66](https://github.com/vispecta-app/vispecta/issues/66))
- **Zoom in the section window** with − / + buttons and keys, pinch on touch screens and
  double-click to fit; the zoom is kept while stepping through the stations.
  ([#65](https://github.com/vispecta-app/vispecta/issues/65))
- **Point clouds load faster and are lighter to navigate:** fewer points are drawn while the camera
  moves, and *Points shown* (100/50/25/10 %) on the card. ([#27](https://github.com/vispecta-app/vispecta/issues/27))
- **Stationing format.** Five formats – `12+345.678`, `123+45.68` (100 m stations), `12.346`,
  `km 12,346`, `12345.678 m` – one setting for the whole app, remembered and saved in projects;
  typing accepts every format. ([#29](https://github.com/vispecta-app/vispecta/issues/29))
- **Warning when models lie far apart** (default > 1000 m, adjustable), compared in map
  coordinates when georeferenced, with the likely cause and ⚠ on the model card.
  ([#28](https://github.com/vispecta-app/vispecta/issues/28))
- **Offset lines and corridors** along alignments and drawn lines: lines in 3D and in station
  sections/drawings, and the elements inside or crossing the band – colour, select, isolate,
  CSV. ([#26](https://github.com/vispecta-app/vispecta/issues/26))
- **Point clouds (steps 1–2).** Load LAS, LAZ, XYZ/CSV/TXT/PTS and PLY next to the IFC models,
  thinned in a worker to a point budget and placed by the models' coordinates or map coordinates
  (IfcMapConversion). Colour by RGB, classification, intensity or elevation, filter by class,
  point size. Section planes clip the cloud; the points near a plane show as dots in the section
  window and in PDF/SVG/DXF drawings, and along the path in longitudinal profiles; measuring
  snaps to points. ([#27](https://github.com/vispecta-app/vispecta/issues/27))
- **A second sample: Chesapeake Bay Bridge-Tunnel.** The start screen now offers two samples.
  The new one is a synthetic 31 km bridge–tunnel corridor from buildingSMART's community samples
  (MIT; geometry from OpenStreetMap, ODbL) with two alignments and 17,553 elements – 26 MB,
  about 5 MB to download. It opens at Island #1 (station 6+083).
  ([#41](https://github.com/vispecta-app/vispecta/issues/41))

## v0.0.3

### Fixed
- **Section window left an empty `about:blank` window behind** when it was docked back from its
  own browser window. Docking now closes the popup window; the popup also closes when the main
  page goes away. ([#38](https://github.com/vispecta-app/vispecta/issues/38))
- **IDS colours could not be cleared from the main view.** *Original colours* in the model
  browser now also removes colours given to single elements – IDS results, filters, smart views
  and BCF viewpoints – and ends a comparison. ([#40](https://github.com/vispecta-app/vispecta/issues/40))
- **Cut faces flickered while navigating.** They were the back faces of the cut solids, drawn at
  their own depth with a hatch in screen space: the hatch crawled over them, and where a cut solid
  touched another one the two z-fought. Cut faces are now real caps, drawn with the stencil buffer
  exactly in the section plane (`src/caps.js`), in a darker tone of the element colour, with the
  hatch fixed in the plane's own axes – also with several planes and in orthographic view.
  ([#37](https://github.com/vispecta-app/vispecta/issues/37))

### Added
- **Reset view** in the *View* menu (Shift+R): original colours, no element transparency,
  everything shown, no X-ray, storey or selection, zoom to all. Models, groups, issues and IDS
  results stay. **Reset all** also removes section planes and measurements.
  ([#40](https://github.com/vispecta-app/vispecta/issues/40))
- Sample models on the start screen with two alignments, *Track* and *Road*
  ([#35](https://github.com/vispecta-app/vispecta/pull/35),
  [#36](https://github.com/vispecta-app/vispecta/pull/36)).

## v0.0.2

See the [release notes](https://github.com/vispecta-app/vispecta/releases).
