import { Express, Request, Response } from 'express';

// Every call of alexa-remote2 that has no hand written route in index.ts is described here.
// The same table registers the express route and the OpenAPI entry shown in the swagger ui.

type ParamType = 'string' | 'number' | 'boolean' | 'json';

type Param = {
    name: string;
    type: ParamType;
    example?: any;
    description?: string;
    required?: boolean;
};

type Method = 'get' | 'post' | 'put' | 'delete';

type Endpoint = {
    path: string;
    method: Method;
    summary: string;
    params: Param[];
    // Calls the library. `done` is the usual (err, body) callback.
    call: (alexa: any, p: Record<string, any>, done: (err: any, body?: any) => void) => void;
};

const DEVICE: Param = { name: 'serialOrName', type: 'string', example: 'Kitchen', description: 'The name or serial number of the device.', required: true };
const str = (name: string, example?: any, description?: string, required = true): Param => ({ name, type: 'string', example, description, required });
const num = (name: string, example?: any, description?: string, required = true): Param => ({ name, type: 'number', example, description, required });
const bool = (name: string, example?: any, description?: string, required = true): Param => ({ name, type: 'boolean', example, description, required });
const json = (name: string, example?: any, description?: string, required = true): Param => ({ name, type: 'json', example, description, required });

const get = (path: string, summary: string, params: Param[], call: Endpoint['call']): Endpoint => ({ path, method: 'get', summary, params, call });
const post = (path: string, summary: string, params: Param[], call: Endpoint['call']): Endpoint => ({ path, method: 'post', summary, params, call });
const put = (path: string, summary: string, params: Param[], call: Endpoint['call']): Endpoint => ({ path, method: 'put', summary, params, call });
const del = (path: string, summary: string, params: Param[], call: Endpoint['call']): Endpoint => ({ path, method: 'delete', summary, params, call });

// Generic getter/setter pairs for the simple per device settings of the library.
const deviceSetting = (name: string, library: string, type: ParamType, example: any, description: string): Endpoint[] => [
    get(`/get${name}`, `Reads the setting: ${description}`, [DEVICE], (a, p, d) => a[`get${library}`](p.serialOrName, d)),
    post(`/set${name}`, `Changes the setting: ${description}`, [DEVICE, { name: 'value', type, example, required: true }], (a, p, d) => a[`set${library}`](p.serialOrName, p.value, d)),
];

// The text Alexa gets to put a device into bluetooth pairing mode. It is spoken to Alexa as
// if a person had said it, so it depends on the language set on the device.
const BLUETOOTH_PAIRING_PHRASE = process.env.ALEXA_BLUETOOTH_PAIRING_PHRASE || 'pair bluetooth';

export const endpoints: Endpoint[] = [
    // ---- Account and household
    get('/getEndpoints', 'Retrieve the endpoints of the Alexa service.', [], (a, p, d) => a.getEndpoints(d)),
    get('/getAccount', 'Retrieve the communication account.', [bool('includeActors', false, undefined, false)], (a, p, d) => a.getAccount(!!p.includeActors, d)),
    get('/getHomeGroup', 'Retrieve the identities of the home group.', [], (a, p, d) => a.getHomeGroup(d)),
    get('/getContacts', 'Retrieve the contacts.', [
        str('includePreferencesByLevel', undefined, undefined, false),
        bool('includeNonAlexaContacts', undefined, undefined, false),
        bool('includeHomeGroupMembers', undefined, undefined, false),
        bool('bulkImportOnly', undefined, undefined, false),
        bool('includeBlockStatus', undefined, undefined, false),
        str('dedupeMode', undefined, undefined, false),
        str('homeGroupId', undefined, undefined, false),
    ], (a, p, d) => a.getContacts(p, d)),
    get('/getConversations', 'Retrieve the conversations.', [
        bool('latest', true, undefined, false),
        bool('includeHomegroup', undefined, undefined, false),
        bool('unread', undefined, undefined, false),
        str('modifiedSinceDate', undefined, undefined, false),
        bool('includeUserName', undefined, undefined, false),
    ], (a, p, d) => a.getConversations(p, d)),
    post('/sendTextMessage', 'Sends a text message to a conversation.', [str('conversationId'), str('text', 'Hello!')], (a, p, d) => a.sendTextMessage(p.conversationId, p.text, d)),
    del('/deleteConversation', 'Deletes a conversation.', [str('conversationId'), str('lastMessageId', '1', undefined, false)], (a, p, d) => a.deleteConversation(p.conversationId, p.lastMessageId, d)),
    get('/getCustomerHistoryRecords', 'Retrieve the voice activity history.', [
        num('startTime', 1700000000000, 'Start in milliseconds since epoch.'),
        num('endTime', 1700086400000, 'End in milliseconds since epoch.'),
        str('recordType', 'VOICE_HISTORY'),
        num('maxRecordSize', 10),
    ], (a, p, d) => a.getCustomerHistoryRecords(p, d)),

    // ---- Devices
    get('/getWakeWords', 'Retrieve the wake words of the devices.', [], (a, p, d) => a.getWakeWords(d)),
    get('/getDevicePreferences', 'Retrieve the preferences of one device, or of all if no device is given.', [{ ...DEVICE, required: false }], (a, p, d) => p.serialOrName ? a.getDevicePreferences(p.serialOrName, d) : a.getDevicePreferences(d)),
    post('/setDevicePreferences', 'Changes the preferences of a device.', [DEVICE, json('preferences', { timeZoneId: 'Europe/Berlin' })], (a, p, d) => a.setDevicePreferences(p.serialOrName, p.preferences, d)),
    get('/getDeviceWifiDetails', 'Retrieve the wifi details of a device.', [DEVICE], (a, p, d) => a.getDeviceWifiDetails(p.serialOrName, d)),
    get('/getAllDeviceVolumes', 'Retrieve the volume of all devices.', [], (a, p, d) => a.getAllDeviceVolumes(d)),
    put('/renameDevice', 'Renames a device.', [DEVICE, str('newName', 'Living room')], (a, p, d) => a.renameDevice(p.serialOrName, p.newName, d)),
    del('/deleteDevice', 'Removes a device from the account.', [DEVICE], (a, p, d) => a.deleteDevice(p.serialOrName, d)),
    get('/getWholeHomeAudioGroups', 'Retrieve the whole home audio groups.', [], (a, p, d) => a.getWholeHomeAudioGroups(d)),
    get('/getSkills', 'Retrieve the installed skills.', [], (a, p, d) => a.getSkills(d)),
    get('/getDeviceSettings', 'Reads a named setting of a device.', [DEVICE, str('settingName', 'brightness')], (a, p, d) => a.getDeviceSettings(p.serialOrName, p.settingName, d)),
    post('/setDeviceSettings', 'Changes a named setting of a device.', [DEVICE, str('settingName', 'brightness'), json('value', 50)], (a, p, d) => a.setDeviceSettings(p.serialOrName, p.settingName, p.value, d)),
    ...deviceSetting('ConnectedSpeakerOptionSetting', 'ConnectedSpeakerOptionSetting', 'string', 'InternalSpeaker', 'which speaker is used (Bluetooth, InternalSpeaker or Aux)')
        .map(e => e.method === 'post' ? { ...e, params: [DEVICE, str('speakerType', 'InternalSpeaker', 'Bluetooth, InternalSpeaker or Aux.')], call: (a: any, p: any, d: any) => a.setConnectedSpeakerOptionSetting(p.serialOrName, p.speakerType, d) } : e),
    ...deviceSetting('AttentionSpanSetting', 'AttentionSpanSetting', 'boolean', true, 'follow-up mode / attention span'),
    ...deviceSetting('AlexaGesturesSetting', 'AlexaGesturesSetting', 'boolean', true, 'gestures'),
    ...deviceSetting('DisplayPowerSetting', 'DisplayPowerSetting', 'boolean', true, 'display on or off'),
    ...deviceSetting('AdaptiveBrightnessSetting', 'AdaptiveBrightnessSetting', 'boolean', true, 'adaptive brightness'),
    ...deviceSetting('ClockTimeFormatSetting', 'ClockTimeFormatSetting', 'string', '24_HOURS', 'clock format (12_HOURS or 24_HOURS)'),
    ...deviceSetting('BrightnessSetting', 'BrightnessSetting', 'number', 50, 'display brightness'),
    get('/getEqualizerEnabled', 'Tells whether the equalizer is supported.', [DEVICE], (a, p, d) => a.getEqualizerEnabled(p.serialOrName, d)),
    get('/getEqualizerRange', 'Retrieve the range of the equalizer.', [DEVICE], (a, p, d) => a.getEqualizerRange(p.serialOrName, d)),
    get('/getEqualizerSettings', 'Retrieve the equalizer settings.', [DEVICE], (a, p, d) => a.getEqualizerSettings(p.serialOrName, d)),
    post('/setEqualizerSettings', 'Changes the equalizer settings.', [DEVICE, num('bass', 0), num('midrange', 0), num('treble', 0)], (a, p, d) => a.setEqualizerSettings(p.serialOrName, p.bass, p.midrange, p.treble, d)),
    get('/getAuxControllerState', 'Retrieve the state of the aux port.', [DEVICE], (a, p, d) => a.getAuxControllerState(p.serialOrName, d)),
    post('/setAuxControllerPortDirection', 'Changes the direction of the aux port.', [DEVICE, str('direction', 'OUTPUT', 'INPUT or OUTPUT.'), str('port', 'aux0', undefined, false)], (a, p, d) => p.port ? a.setAuxControllerPortDirection(p.serialOrName, p.direction, p.port, d) : a.setAuxControllerPortDirection(p.serialOrName, p.direction, d)),

    // ---- Bluetooth
    get('/getBluetooth', 'Retrieve the bluetooth state and paired devices of all devices.', [bool('cached', true, undefined, false)], (a, p, d) => a.getBluetooth(p.cached !== false, d)),
    post('/connectBluetooth', 'Connects a device to an already paired bluetooth device.', [DEVICE, str('btAddress', '00:11:22:33:44:55', 'Address of the paired bluetooth device.')], (a, p, d) => a.connectBluetooth(p.serialOrName, p.btAddress, d)),
    post('/disconnectBluetooth', 'Disconnects a bluetooth device from the device.', [DEVICE, str('btAddress', '00:11:22:33:44:55')], (a, p, d) => a.disconnectBluetooth(p.serialOrName, p.btAddress, d)),
    post('/unpairBluetooth', 'Removes a paired bluetooth device from the device.', [DEVICE, str('btAddress', '00:11:22:33:44:55')], (a, p, d) => a.unpaireBluetooth(p.serialOrName, p.btAddress, d)),
    post('/bluetoothPairingMode',
        'Asks the device to enter bluetooth pairing mode, so a phone can find it. The Alexa API has no call for this, so it speaks a text command to the device (default "pair bluetooth", env ALEXA_BLUETOOTH_PAIRING_PHRASE). It must be in the language of the device.',
        [DEVICE, str('phrase', undefined, 'Overrides the phrase that is sent to the device.', false)],
        (a, p, d) => {
            a.sendSequenceCommand(p.serialOrName, 'textCommand', p.phrase || BLUETOOTH_PAIRING_PHRASE, d);
        }),

    // ---- Lists
    get('/getListsV2', 'Retrieve the lists (new api).', [], (a, p, d) => a.getListsV2(d)),
    get('/getList', 'Retrieve one list.', [str('listId')], (a, p, d) => a.getList(p.listId, d)),
    get('/getListV2', 'Retrieve one list (new api).', [str('listId')], (a, p, d) => a.getListV2(p.listId, d)),
    get('/getListItems', 'Retrieve the items of a list.', [str('listId'), str('completed', undefined, undefined, false)], (a, p, d) => a.getListItems(p.listId, { completed: p.completed }, d)),
    get('/getListItemsV2', 'Retrieve the items of a list (new api).', [str('listId'), str('completed', undefined, undefined, false)], (a, p, d) => a.getListItemsV2(p.listId, { completed: p.completed }, d)),
    post('/addListItem', 'Adds an item to a list.', [str('listId'), str('value', 'Milk')], (a, p, d) => a.addListItem(p.listId, { value: p.value }, d)),
    put('/updateListItem', 'Changes an item of a list.', [str('listId'), str('listItemId'), str('value', 'Milk', undefined, false), bool('completed', false, undefined, false), str('version', undefined, undefined, false)], (a, p, d) => a.updateListItem(p.listId, p.listItemId, { value: p.value, completed: p.completed, version: p.version }, d)),
    del('/deleteListItem', 'Removes an item from a list.', [str('listId'), str('listItemId')], (a, p, d) => a.deleteListItem(p.listId, p.listItemId, {}, d)),

    // ---- Alarms, timers, reminders and notifications
    get('/getReminders', 'Retrieve the reminders.', [bool('cached', true, undefined, false)], (a, p, d) => a.getReminders(p.cached !== false, d)),
    get('/getNotifications', 'Retrieve alarms, timers and reminders.', [bool('cached', true, undefined, false)], (a, p, d) => a.getNotifications(p.cached !== false, d)),
    post('/setReminder', 'Creates a reminder.', [DEVICE, num('timestamp', 1900000000000, 'When, in milliseconds since epoch.'), str('label', 'Take the bread out')], (a, p, d) => a.setReminder(p.serialOrName, p.timestamp, p.label, d)),
    post('/createNotification', 'Creates an alarm, timer or reminder.', [
        DEVICE, str('type', 'Alarm', 'Alarm, Timer or Reminder.'), str('label', undefined, undefined, false),
        num('value', 1900000000000, 'When, in milliseconds since epoch.'), str('status', 'ON', undefined, false),
    ], (a, p, d) => {
        const notification = a.createNotificationObject(p.serialOrName, p.type, p.label, p.value, p.status || 'ON');
        if (!notification) return d(new Error('Unknown Device or Serial number'));
        a.createNotification(notification, d);
    }),
    put('/changeNotification', 'Changes the time of an alarm, timer or reminder.', [json('notification', {}, 'An entry from getNotifications.'), num('value', 1900000000000)], (a, p, d) => a.changeNotification(p.notification, p.value, d)),
    put('/setNotification', 'Saves a changed alarm, timer or reminder.', [json('notification', {}, 'An entry from getNotifications.')], (a, p, d) => a.setNotification(p.notification, d)),
    del('/deleteNotification', 'Deletes an alarm, timer or reminder.', [json('notification', {}, 'An entry from getNotifications.')], (a, p, d) => a.deleteNotification(p.notification, d)),
    put('/cancelNotification', 'Cancels the next occurrence of an alarm or reminder.', [json('notification', {}, 'An entry from getNotifications.')], (a, p, d) => a.cancelNotification(p.notification, d)),
    get('/getNotificationSounds', 'Retrieve the sounds for alarms or timers.', [DEVICE, str('alertType', 'Alarm', 'Timer or Alarm.', false)], (a, p, d) => p.alertType ? a.getNotificationSounds(p.serialOrName, p.alertType, d) : a.getNotificationSounds(p.serialOrName, d)),
    get('/getDeviceNotificationState', 'Retrieve the alarm volume of a device.', [DEVICE], (a, p, d) => a.getDeviceNotificationState(p.serialOrName, d)),
    post('/setDeviceNotificationVolume', 'Changes the alarm volume of a device.', [DEVICE, num('volumeLevel', 50)], (a, p, d) => a.setDeviceNotificationVolume(p.serialOrName, p.volumeLevel, d)),
    post('/setAlarmVolume', 'Changes the alarm volume of a device.', [DEVICE, num('volume', 50)], (a, p, d) => a.setAlarmVolume(p.serialOrName, p.volume, d)),
    get('/getDeviceNotificationDefaultSound', 'Retrieve the default sound for alarms or timers.', [DEVICE, str('notificationType', 'Alarm', 'Alarm or Timer.')], (a, p, d) => a.getDeviceNotificationDefaultSound(p.serialOrName, p.notificationType, d)),
    post('/setDeviceNotificationDefaultSound', 'Changes the default alarm sound.', [DEVICE, str('notificationType', 'Alarm'), str('soundId')], (a, p, d) => a.setDeviceNotificationDefaultSound(p.serialOrName, p.notificationType, p.soundId, d)),
    get('/getAscendingAlarmState', 'Tells whether alarms get louder slowly.', [DEVICE], (a, p, d) => a.getAscendingAlarmState(p.serialOrName, d)),
    post('/setDeviceAscendingAlarmState', 'Turns alarms that get louder slowly on or off.', [DEVICE, bool('ascendingAlarmEnabled', true)], (a, p, d) => a.setDeviceAscendingAlarmState(p.serialOrName, p.ascendingAlarmEnabled, d)),

    // ---- Do not disturb
    get('/getDoNotDisturb', 'Retrieve the do not disturb state of all devices.', [], (a, p, d) => a.getDoNotDisturb(d)),
    post('/setDoNotDisturb', 'Turns do not disturb on or off for a device.', [DEVICE, bool('enabled', true)], (a, p, d) => a.setDoNotDisturb(p.serialOrName, p.enabled, d)),

    // ---- Playback
    get('/getPlayerQueue', 'Retrieve the playing queue.', [DEVICE, num('size', 50, undefined, false)], (a, p, d) => p.size ? a.getPlayerQueue(p.serialOrName, p.size, d) : a.getPlayerQueue(p.serialOrName, d)),
    post('/sendMessage', 'Controls playback of a device.', [
        DEVICE, str('command', 'pause', 'play, pause, next, previous, forward, rewind, volume, shuffle, repeat or jump.'),
        json('value', undefined, 'Needed for volume (0-100), shuffle and repeat (true/false).', false),
    ], (a, p, d) => a.sendMessage(p.serialOrName, p.command, p.value, d)),
    get('/tuneinSearch', 'Searches TuneIn stations.', [str('query', 'jazz')], (a, p, d) => a.tuneinSearch(p.query, d)),
    get('/tuneinSearchRaw', 'Searches TuneIn stations, unprocessed.', [str('query', 'jazz')], (a, p, d) => a.tuneinSearchRaw(p.query, d)),
    post('/setTunein', 'Plays a TuneIn station.', [DEVICE, str('guideId', 's24861'), str('contentType', 'station', undefined, false)], (a, p, d) => p.contentType ? a.setTunein(p.serialOrName, p.guideId, p.contentType, d) : a.setTunein(p.serialOrName, p.guideId, d)),
    post('/playAudible', 'Plays an Audible book.', [DEVICE, str('searchPhrase', 'The Hobbit')], (a, p, d) => a.playAudible(p.serialOrName, p.searchPhrase, d)),

    // ---- Routines and sequences
    get('/getAutomationRoutines', 'Retrieve the routines.', [num('limit', 2000, undefined, false)], (a, p, d) => a.getAutomationRoutines(p.limit || 2000, d)),
    post('/executeAutomationRoutine', 'Runs a routine on a device.', [DEVICE, json('routine', {}, 'An entry from getAutomationRoutines.')], (a, p, d) => a.executeAutomationRoutine(p.serialOrName, p.routine, d)),
    get('/getRoutineSkillCatalog', 'Retrieve the skill catalog usable in routines.', [str('catalogId', 'Root', undefined, false), num('limit', 100, undefined, false)], (a, p, d) => a.getRoutineSkillCatalog(p.catalogId || 'Root', p.limit || 100, d)),
    get('/getRoutineSoundList', 'Retrieve the sounds usable in routines.', [], (a, p, d) => a.getRoutineSoundList(d)),
    post('/sendMultiSequenceCommand', 'Sends several commands as one sequence.', [
        json('serialOrName', 'Kitchen', 'A device name or serial, or a list of them.'),
        json('commands', [{ command: 'speak', value: 'Hello' }, { command: 'volume', value: 30 }], 'List of {command, value, device?} or {sequencetype, nodes}.'),
        str('sequenceType', 'SerialNode', 'SerialNode or ParallelNode.', false),
    ], (a, p, d) => a.sendMultiSequenceCommand(p.serialOrName, p.commands, p.sequenceType || 'SerialNode', undefined, d)),

    // ---- Smart home
    get('/getSmarthomeDevicesV2', 'Retrieve the smart home devices (new api).', [], (a, p, d) => a.getSmarthomeDevicesV2(d)),
    get('/getSmarthomeGroups', 'Retrieve the smart home groups.', [], (a, p, d) => a.getSmarthomeGroups(d)),
    get('/getSmarthomeEntities', 'Retrieve the smart home entities.', [], (a, p, d) => a.getSmarthomeEntities(d)),
    get('/getFireTVEntities', 'Retrieve the Fire TV entities.', [], (a, p, d) => a.getFireTVEntities(d)),
    get('/getSmarthomeBehaviourActionDefinitions', 'Retrieve the smart home actions usable in routines.', [], (a, p, d) => a.getSmarthomeBehaviourActionDefinitions(d)),
    post('/discoverSmarthomeDevice', 'Starts the discovery of smart home devices.', [], (a, p, d) => a.discoverSmarthomeDevice(d)),
    post('/querySmarthomeDevices', 'Queries the state of smart home devices.', [
        json('toQuery', ['amzn1.alexa.endpoint.example'], 'List of ids.'), str('entityType', 'APPLIANCE', 'APPLIANCE or GROUP.', false), num('maxTimeout', undefined, undefined, false),
    ], (a, p, d) => a.querySmarthomeDevices(p.toQuery, p.entityType || 'APPLIANCE', p.maxTimeout || null, d)),
    post('/executeSmarthomeDeviceAction', 'Runs an action on smart home devices.', [
        json('entityIds', ['amzn1.alexa.endpoint.example'], 'List of ids.'), json('parameters', { action: 'turnOn' }), str('entityType', 'APPLIANCE', 'APPLIANCE or GROUP.', false),
    ], (a, p, d) => a.executeSmarthomeDeviceAction(p.entityIds, p.parameters, p.entityType || 'APPLIANCE', d)),
    put('/setEnablementForSmarthomeDevice', 'Enables or disables a smart home device.', [str('smarthomeDevice'), bool('enabled', true)], (a, p, d) => a.setEnablementForSmarthomeDevice(p.smarthomeDevice, p.enabled, d)),
    del('/deleteSmarthomeDevice', 'Deletes a smart home device.', [str('smarthomeDevice')], (a, p, d) => a.deleteSmarthomeDevice(p.smarthomeDevice, d)),
    del('/deleteSmarthomeGroup', 'Deletes a smart home group.', [str('smarthomeGroup')], (a, p, d) => a.deleteSmarthomeGroup(p.smarthomeGroup, d)),
    del('/deleteAllSmarthomeDevices', 'Deletes ALL smart home devices.', [], (a, p, d) => a.deleteAllSmarthomeDevices(d)),
];

function coerce(param: Param, raw: any): any {
    if (raw === undefined || raw === '') return undefined;
    switch (param.type) {
        case 'number': {
            const n = Number(raw);
            if (Number.isNaN(n)) throw new Error(`${param.name} must be a number`);
            return n;
        }
        case 'boolean':
            if (typeof raw === 'boolean') return raw;
            if (raw === 'true') return true;
            if (raw === 'false') return false;
            throw new Error(`${param.name} must be true or false`);
        case 'json':
            if (typeof raw !== 'string') return raw;
            try { return JSON.parse(raw); } catch { return raw; }
        default:
            return String(raw);
    }
}

function schemaOf(param: Param) {
    switch (param.type) {
        case 'number': return { type: 'number', example: param.example };
        case 'boolean': return { type: 'boolean', example: param.example };
        case 'json': return { example: param.example, description: 'Any JSON value.' };
        default: return { type: 'string', example: param.example };
    }
}

export function buildPaths(): Record<string, any> {
    const paths: Record<string, any> = {};
    for (const e of endpoints) {
        const inBody = e.method === 'post' || e.method === 'put';
        const operation: any = {
            summary: e.summary,
            responses: {
                200: { description: 'Result of the call.', content: { 'application/json': { schema: { type: 'object' } } } },
                400: { description: 'Bad request. Invalid input parameters.' },
                500: { description: 'Internal server error.' },
                503: { description: 'Not connected to Alexa. Use /reconnect.' },
            },
        };
        if (inBody) {
            if (e.params.length > 0) {
                operation.requestBody = {
                    required: e.params.some(p => p.required),
                    content: {
                        'application/json': {
                            schema: {
                                type: 'object',
                                properties: Object.fromEntries(e.params.map(p => [p.name, { ...schemaOf(p), description: p.description }])),
                                required: e.params.filter(p => p.required).map(p => p.name),
                            },
                        },
                    },
                };
            }
        } else {
            operation.parameters = e.params.map(p => ({
                in: 'query', name: p.name, required: !!p.required, description: p.description, schema: schemaOf(p),
            }));
        }
        paths[e.path] = { ...paths[e.path], [e.method]: operation };
    }
    return paths;
}

export function registerEndpoints(app: Express, getAlexa: () => any) {
    for (const e of endpoints) {
        const handler = (req: Request, res: Response) => {
            const alexa = getAlexa();
            if (!alexa) {
                return res.status(503).json({ error: 'Not connected to Alexa. Open /reconnect to log in.' });
            }
            const source = (e.method === 'post' || e.method === 'put') ? (req.body || {}) : req.query;
            const values: Record<string, any> = {};
            try {
                for (const param of e.params) {
                    const value = coerce(param, source[param.name]);
                    if (value === undefined && param.required) {
                        return res.status(400).json({ error: `Missing parameter ${param.name}` });
                    }
                    if (value !== undefined) values[param.name] = value;
                }
            } catch (err: any) {
                return res.status(400).json({ error: err.message });
            }
            let answered = false;
            const done = (err: any, body?: any) => {
                if (answered || res.headersSent) return;
                answered = true;
                if (err) {
                    console.log(`${e.path} failed: ${err.message || err}`);
                    return res.status(500).json({ error: 'Something went wrong' });
                }
                res.status(200).json(body === undefined ? {} : body);
            };
            try {
                e.call(alexa, values, done);
            } catch (err: any) {
                done(err);
            }
        };
        app[e.method](e.path, handler);
    }
}
