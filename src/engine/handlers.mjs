import {menuHandlers} from './menu.mjs';
import {cartHandlers} from './cart.mjs';
import {handoffHandlers} from './handoff.mjs';
import {orderHandlers} from './orders.mjs';
import {helpHandlers} from './help.mjs';
import {deviceHandlers} from './devices.mjs';
import {appHandlers} from './app.mjs';
import {voiceHandlers} from './voice.mjs';
import {managerHandlers} from './manager.mjs';

/** operationId → 처리. (x, {params, query, body, headers}) → [상태, 본문] */
export const handlers={...menuHandlers,...cartHandlers,...handoffHandlers,...orderHandlers,...helpHandlers,...deviceHandlers,...appHandlers,...voiceHandlers,...managerHandlers};
