// What the pages and the build use of the live glasses screen.
import { buttons, render, type Page, type Ui } from '../../../../plugin/src/screens.ts'
import { drawBoxes } from '../../../../plugin/src/draw.ts'

export { Demo, type Gesture, type Outcome } from './story.ts'
export { sceneOf, scenes } from './scenes.ts'
/** A page as the inside of a 576x288 <svg>, and as text. */
export const draw = (page: Page): string => drawBoxes(page.boxes)
export const pageOf = (ui: Ui): Page => render(ui)
/** The app wants a second tap on the first button of this screen. */
export const needsTwoTaps = (ui: Ui): boolean => !!buttons(ui)[0]?.arm
