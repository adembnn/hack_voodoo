# PathFlow — Plan de mise en mobile / responsive

## 1. Diagnostic actuel

### ✅ Acquis
- `<meta name="viewport">` correct (`width=device-width, initial-scale=1, user-scalable=no`).
- Tous les inputs jeu/UI passent par `pointerdown`/`pointerup`/`pointermove` → fonctionnent au touch sans modification.
- `touch-action: manipulation`, `-webkit-tap-highlight-color: transparent`, `user-select: none` déjà appliqués globalement.
- Le `WebGLRenderer` gère déjà `setPixelRatio(min(devicePixelRatio, 2))` et un `resize()` correct.
- Quelques media queries existent à `max-width: 520px` (HUD, components, menus).

### ⚠️ Problèmes responsives
| Zone | Problème | Impact mobile |
|---|---|---|
| `html, body, #app` | utilise `100vh` et `100vw` | Sur iOS Safari, l'URL bar fait sauter la hauteur (le bottom-nav peut être coupé). |
| Boutons flottants Home (`daily-gift`, `editor-btn`, `mylevels-btn`, `levels-btn`) | width 84px, top fixés à 110px / 218px de chaque côté | Sur iPhone SE (320–375 px), ils se chevauchent avec les pills coin/heart et l'aura CTA. |
| `.bottom-nav` | hauteur 130 px | Mange l'écran sur petits téléphones, et le `home-cta` se retrouve trop bas. |
| `.home-cta-aura` | 360×360 px en dur | Déborde franchement sur 360 px de large. |
| `.hud-topbar` | `auto 1fr auto` avec queue centrale + score gauche + timer 70 px droit | À 360 px de large, les pills score (110 min) + timer (70) + queue (130 min) saturent → wrap, désalignement. |
| `.hud-actions` | colonne à `right: 14px; bottom: 110px` | Cache une partie du canvas / chevauche les power-ups en paysage. |
| `.color-picker-grid` | `repeat(3, 1fr)` à 260 px min | OK mais étroit, rend mal en portrait étroit. |
| `.editor-panel` | absolute, top 20, right 20, width 240, max-height 100vh | Couvre la moitié droite du canvas → impossible d'éditer sur mobile. |
| `.level-row` | `grid-template-columns: 110px 80px 1fr` | Sur 360 px, le titre/étoiles débordent. |
| `.coin-pack-grid` | `minmax(130px, 1fr)` | Forcé à 2 colonnes mais cartes très petites, lisibilité réduite. |
| `.bundle-card .bundle-body` | thumb 88 px + texte | Texte écrasé sur portrait. |
| `.modal` | min-width 280 px, max-width 380 px, `width: 100vw - 48 px` | OK mais hauteur peut dépasser le viewport (EOL modal avec stats + boutons). |
| `EndOfLevelModal`, `MysteryBox reveal`, `mylevels-modal` | pas de `max-height` ni `overflow-y` | Risque coupure en bas sur petits écrans. |
| Caméra `GameScene` (`fov 46°`, position fixe `(0, 12, 9)`) | non ajustée en portrait | En 9:19, le réseau de routes peut être coupé sur les côtés. |
| Caméra `MainMenuScene` (`fov 40°`) | idem | Bus + arbres mal cadrés sur portrait. |
| Caméra `EditorScene` (ortho `[-10..10]`) | resize multiplie déjà l'aspect, OK mais pas optimisé pour petits écrans | À 360 px, on voit ~7 unités de jeu → trop dézoomé pour viser un node. |
| `score-pop` projeté à `window.innerWidth * x` | OK mais doit rester valide après resize | Vérifier rapidité du recalcul. |
| Pas de support `safe-area-inset-*` | iPhone notch / home indicator coupent le contenu | Topbar et bottom-nav doivent respecter les insets. |

---

## 2. Stratégie de breakpoints

On adopte **3 breakpoints** :

```css
/* Tablette/PC (≥ 768px) — design actuel */
/* Mobile classique (≤ 767px) — adaptations principales */
@media (max-width: 767px) { … }
/* Mobile compact (≤ 380px) — cas extrême iPhone SE */
@media (max-width: 380px) { … }
/* Paysage court (mobile orienté horizontal) */
@media (max-height: 480px) and (orientation: landscape) { … }
```

Plus une variable CSS dynamique `--vh` mise à jour en JS sur `resize`/`orientationchange` pour palier le souci `100vh` iOS :

```ts
// dans main.ts handleResize
document.documentElement.style.setProperty(
  "--vh",
  `${window.innerHeight * 0.01}px`,
);
```

Et en CSS : `height: calc(var(--vh, 1vh) * 100);` pour `html, body, #app`.

Optionnellement, utiliser `100dvh` (dynamic viewport) avec fallback sur la variable.

---

## 3. Modifications par fichier

### A. `index.html`
- Ajouter `viewport-fit=cover` au meta viewport pour recevoir les safe-area insets.

### B. `src/main.ts`
- Mettre à jour `--vh` dans `handleResize`.
- Appeler `handleResize` aussi sur `orientationchange`.

### C. `src/styles/main.css` (globals)
- `html, body, #app` : remplacer `height: 100%` par `height: calc(var(--vh, 1vh) * 100)` + fallback `100dvh`.
- `#app` : `padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)`.
- Ajouter `.boot-logo` : font-size clamp plus agressif (`clamp(48px, 14vw, 110px)`).
- Boot bar : `width: min(240px, 60vw)`.
- Réduire les `.title` clamp pour éviter overflow.

### D. `src/styles/components.css`
- `.bottom-nav` : hauteur `clamp(96px, 14vh, 130px)`, padding-bottom `max(8px, env(safe-area-inset-bottom))`.
- `.nav-tab .nav-icon` : `font-size: clamp(40px, 10vw, 56px)` ; `width/height: clamp(64px, 16vw, 86px)`.
- `.nav-tab.is-active .nav-icon` : scale réduit en mobile.
- `.btn-3d` : variantes `is-xl`/`is-lg` plus modestes en mobile.
- `.modal` : `max-height: calc(var(--vh, 1vh) * 100 - 48px)` + `overflow-y: auto`.
- `.bundle-card .bundle-body` : `grid-template-columns: 1fr` sur ≤380px, thumb plus petit.
- `.coin-pack-grid` : `minmax(110px, 1fr)`.
- `.pill-3d` : `font-size: 16px` et `padding: 4px 12px 4px 6px` en mobile.

### E. `src/styles/menus.css`
- `.menu-screen` : hauteur basée sur `--vh`.
- `.topbar` : padding réduit, gap réduit en mobile compact.
- Boutons flottants `.daily-gift`, `.editor-btn`, `.mylevels-btn`, `.levels-btn` :
  - En mobile (`≤767px`) : `width: 64px`, `top: 88px`, font sizes réduits.
  - `mylevels-btn` / `levels-btn` : `top: 168px` (au lieu de 218 px).
  - Sur ≤380px : `width: 56px`.
- `.home-cta-aura` : `width/height: min(360px, 80vw)`.
- `.home-cta-confetti` : confetti adoucies pour ne pas déborder.
- `.shop-content` / `.settings-content` / `.level-content` : `padding-bottom` `max(110px, calc(120px + env(safe-area-inset-bottom)))`.
- `.level-row` : `grid-template-columns: 60px 60px 1fr` sur ≤380px.
- `.editor-panel` :
  - Sur ≤767px → bascule en **bottom-sheet** :
    ```
    position: fixed;
    inset: auto 0 0 0;        /* full width, ancré en bas */
    width: 100%;
    max-height: 50vh;
    transform: translateY(calc(100% - 56px));    /* poignée visible */
    transition: transform 240ms;
    border-radius: 18px 18px 0 0;
    ```
    - Une poignée `.editor-panel-handle` cliquable bascule la classe `.is-open`.
    - `.is-open` → `transform: translateY(0)`.
  - Body interne défile naturellement.
- `.mylevels-modal` `.mylevels-card` : `max-height: calc(var(--vh) * 100 - 32px)`.

### F. `src/styles/hud.css`
- `.hud-topbar` : sur mobile, `grid-template-columns: auto 1fr auto`, gap 6px, queue cachée si <360px ou réduite à `max-width: 30vw`.
- `.hud-coin-block` : `min-width: 90px`, padding réduit.
- `.timer-ring` : `clamp(50px, 14vw, 70px)` ; SVG suit la taille dynamiquement (déjà attribut + CSS).
- `.hud-actions` : `right: 8px`, `bottom: max(96px, calc(96px + env(safe-area-inset-bottom)))`, width `clamp(72px, 22vw, 88px)`.
- `.color-picker-grid` : `repeat(2, 1fr)` sur ≤380px ; ajuster swatch dot à 32 px.
- `.color-picker` : `width: min(340px, calc(100vw - 32px))`.
- `.hud-ff-hint` : font-size 11px, bottom 96px sur mobile.

### G. `src/scenes/GameScene.ts`
- Étendre `resize(w, h)` :
  ```ts
  resize(w, h) {
    const aspect = w / h;
    this.camera.aspect = aspect;
    // En portrait étroit, élargir la fov et reculer la caméra pour que tout
    // le réseau soit visible. fov passe de 46 à ~58, position z de 9 à 11.
    if (aspect < 1) {
      this.camera.fov = THREE.MathUtils.clamp(46 + (1 - aspect) * 18, 46, 62);
      this.camera.position.set(0, 12 + (1 - aspect) * 2, 9 + (1 - aspect) * 2.5);
      this.camera.lookAt(0, 0, 0);
    } else {
      this.camera.fov = 46;
      this.camera.position.set(0, 12, 9);
      this.camera.lookAt(0, 0, 0);
    }
    this.camera.updateProjectionMatrix();
  }
  ```
- Vérifier `score-pop` recalculé sur la dernière frame (déjà OK, valeur lue à chaque pop).

### H. `src/scenes/MainMenuScene.ts`
- `resize(w, h)` : recule la caméra et abaisse `lookAt` quand aspect < 1.
- Ajuster les arbres ? non, ils sont assez larges. La caméra fait le travail.

### I. `src/scenes/EditorScene.ts`
- `resize(w, h)` : si aspect < 1 (portrait), garder ortho mais zoomer in (multiplier par un facteur < 1) pour que les nodes restent lisibles. Le panel passe en bottom-sheet → la zone visible canvas est ≈ `vh - 56px` ; on adapte `top/bottom` en conséquence.
- Ajouter une poignée DOM `.editor-panel-handle` au `buildPanel()`, visible en mobile (CSS `display: none` sur tablette).
- Action de la poignée : toggle `.is-open` sur `.editor-panel`. Quand fermée, le canvas est plein. Quand ouvert, le panel monte à 50% de hauteur.
- Bouton "Test" reste accessible en haut de la poignée.

### J. `src/scenes/ShopScene.ts` / `LevelMapScene.ts` / `SettingsScene.ts`
- Aucune logique TS à modifier ; juste les styles CSS associés.
- Vérifier l'animation `.coin-fly` (positionnée en JS via `getBoundingClientRect`) : elle marche déjà.

### K. `src/ui/EndOfLevelModal.ts`
- Ajouter `max-height` + `overflow-y: auto` via une classe `.eol-modal` (déjà appliqué dans CSS commun via `.modal` ; vérifier que la stat-grid n'enfreint pas).
- Vérifier que les boutons primaire/secondaire ne dépassent pas en largeur.

### L. `src/game/MysteryBox.ts` (modal)
- Le `reveal-card-wrap` 140×180 px peut rester ; juste s'assurer qu'il rentre.

---

## 4. Tests à exécuter (validation)

### Build
```bash
npm run build       # type-check + bundle
```
Doit passer sans erreur TS ni Vite.

### Validation visuelle (DevTools → device toolbar)
Tester ces résolutions :
- **iPhone SE** 375×667
- **iPhone 12 Pro** 390×844
- **iPhone 14 Plus** 414×896
- **Pixel 5** 393×851
- **Galaxy S20** 360×800 (compact)
- **Paysage iPhone 12** 844×390

Pour chaque résolution, parcourir :
1. Boot splash → Home → pop balloon (touch + sound + coin gain).
2. Daily gift bubble → claim flow.
3. Levels button → LevelMap → click un level débloqué.
4. My Levels → modal → ouvrir, fermer, jouer un level user.
5. Editor → poignée → ouvrir/fermer panel → ajouter node, edge, station, exit, spawn → drag node → test → retour.
6. Shop → bundles + coin packs (scroll vertical).
7. Settings → toggles.
8. **Gameplay** :
   - Touch sur node → spawn bus (color picker) → choisir couleur → bus apparaît.
   - Touch maintenu (long press) → fast-forward indicator s'allume.
   - Action "Place barrier" → tap canvas → barrière placée.
   - Combo + banner s'affichent correctement.
   - End-of-level modal (win + fail) → boutons cliquables sans dépassement.
   - Mystery box reveal.

### Critères d'acceptation
- Aucun élément n'est coupé par le bord ou par les insets safe-area.
- Tous les boutons ont une zone touch ≥ 40 px.
- Pas de scroll horizontal sur aucune scène.
- 3D scene visible entièrement (pas de coupe gauche/droite) en portrait.
- Performance ≥ 30 fps sur Pixel 5 simulé.

---

## 5. Itération

Si après le passage initial il reste des bugs visuels ou d'interaction, on itère par :
1. Reproduire le bug avec une résolution précise.
2. Patch ciblé (CSS ou TS).
3. Re-tester.

Le travail se fait en mode **Code** ; au moindre doute structurel on revient en **Architect**.
