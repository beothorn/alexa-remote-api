import Alexa, { CallbackWithError, CallbackWithErrorAndBody, SequenceNodeCommand, SequenceValue, Serial, SerialOrNameOrArray } from 'alexa-remote2';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import swaggerJsdoc from 'swagger-jsdoc';
import swaggerUi from 'swagger-ui-express';
import { buildPaths, registerEndpoints } from './endpoints';

// Amazon's login page asks the browser to turn every request into https. The login proxy of
// alexa-cookie2 only speaks http and passes that on, so submitting the form fails with
// ERR_SSL_PROTOCOL_ERROR. Drop that one instruction from the headers we send.
const setHeader = http.ServerResponse.prototype.setHeader;
http.ServerResponse.prototype.setHeader = function (name: string, value: any) {
    if (name.toLowerCase() === 'content-security-policy') {
        const kept = ([] as string[]).concat(value)
            .filter(policy => !/^\s*upgrade-insecure-requests\b/i.test(policy));
        if (kept.length === 0) return this;
        value = kept;
    }
    return setHeader.call(this, name, value);
};

const args = process.argv.slice(2);
const configFilePath = args[0];

let config = {
    proxyOwnIp: 'localhost',
    proxyPort: 3366,
    expressPort: 3377
}

if(configFilePath) {
    config = readFromFileAbsolutePath(configFilePath);
}

const options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'My API',
      version: '1.0.0',
      // Swagger ui shows this as markdown. A link is the way to open /reconnect, because
      // "Try it out" cannot follow the redirect to the Amazon login.
      description: '[Log in to Amazon again (reconnect)](/reconnect)',
    },
  },
  apis: ['./src/**/*.ts'], // files containing annotations as above
};

const specs: any = swaggerJsdoc(options);
specs.paths = { ...specs.paths, ...buildPaths() };


const cookiePath = 'alexa-cookie.txt';
const homeDir = os.homedir();
const separator = path.sep;
const alexaRemotePath = path.join(homeDir, '.alexaRemote');

if (!fs.existsSync(alexaRemotePath)) {
    fs.mkdirSync(alexaRemotePath);
}
// The saved files give access to the Amazon account.
restrictToOwner(alexaRemotePath, 0o700);
for (const file of fs.readdirSync(alexaRemotePath)) {
    restrictToOwner(path.join(alexaRemotePath, file), 0o600);
}

console.log(`Using folder: ${alexaRemotePath}`);

const expressPort = config.expressPort;
const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(specs));

let alexa:Alexa;

function startAlexa(cookie: any, errorHandler: CallbackWithError) {
    // Stop the refresh timer of a previous connection.
    alexa?.stop();
    const instance = new Alexa();
    alexa = instance;
    instance.on('cookie', () => {
        // cookieData holds the refresh token needed to renew the login after a restart.
        // The cookie string given to this event is not enough for that.
        if (instance === alexa && instance.cookieData) {
            writeToFile(cookiePath, instance.cookieData);
        }
    });
    instance.init(
        {
            cookie: cookie,
            proxyOnly: true,
            proxyOwnIp: config.proxyOwnIp, //'192.168.2.169',
            proxyPort: config.proxyPort,
            proxyLogLevel: 'warn',
            bluetooth: true,
            // The library logs cookies and tokens, so only enable this to debug.
            logger: process.env.ALEXA_DEBUG ? console.log : undefined,
        },
        // A replaced connection must not answer or report anything anymore.
        ((err) => { if (instance === alexa) errorHandler(err); }) as CallbackWithError
    );
}

// Closes the login proxy, which lives in alexa-cookie2 and is shared by all instances.
// The library only calls back when a proxy was open, so do not wait forever.
function stopProxy(instance: Alexa): Promise<void> {
    return new Promise(resolve => {
        const timer = setTimeout(resolve, 3000);
        instance.stopProxyServer(() => {
            clearTimeout(timer);
            resolve();
        });
    });
}

const cookieFromFile:any = readFromFile(cookiePath);
// Without these the library cannot renew the login, and with no macDms it retries forever.
if (cookieFromFile?.localCookie && cookieFromFile.refreshToken && cookieFromFile.macDms) {
    startAlexa(cookieFromFile, ((err) => {
        if (err) {
            console.log(err.message);
        } else {
            console.log('Alexa connection was reinitialized');
        }
    }) as CallbackWithError);
} else if (cookieFromFile) {
    console.warn('Saved login cannot be renewed (old or incomplete). Use /reconnect to log in again.');
}

app.get('/', (req, res) => {
    if (!alexa) {
        res.send('Use <a href="/reconnect">/reconnect</a> to start and <a href="/api-docs">/api-docs</a> to see endpoints. Please change your authentication to use an OTP instead of SMS or email.');
    } else {
        res.redirect('/api-docs');
    }
});

/**
 * @swagger
 * /clearCookies:
 *   delete:
 *     summary: Deletes cookies and other persisted files.
 */
app.delete('/clearCookies', (req, res) => {
    fs.rmSync(alexaRemotePath, { recursive: true, force: true });
    fs.mkdirSync(alexaRemotePath, { mode: 0o700 });
    res.sendStatus(200);
});

/**
 * @swagger
 * /reconnect:
 *   get:
 *     summary: Forgets the current login and redirects to the login on amazon via proxy.
 *     description: Also available as a link at the top of this page. Open it in the browser, "Try it out" cannot follow the redirect.
 *     responses:
 *       302:
 *         description: Redirect to the login proxy.
 */
app.get('/reconnect', async (req, res) => {
    // The login proxy is shared by the whole process. If the previous one is still open, or the
    // old connection is still trying to renew an invalid login, the new proxy cannot start.
    // So drop everything of the old connection first.
    const previous = alexa;
    alexa = undefined as unknown as Alexa;
    if (previous) {
        previous.stop();
        await stopProxy(previous);
    }
    fs.rmSync(path.join(alexaRemotePath, cookiePath), { force: true });
    // The library calls this again after the login and after each cookie renewal,
    // but the request can only be answered once.
    startAlexa({}, ((err) => {
        if (err) {
            console.log(err.message);
        } else {
            console.log('Alexa connection was reinitialized');
        }
        if (res.headersSent) return;
        if (err) {
            const url = extractUrl(err.message);
            if (url == 'no match') {
                res.status(500).send(`Error reinitializing: ${err.message}`);
            } else {
                res.redirect(url);
            }
        } else {
            res.send('alexa connection was reinitialized');
        }
    }) as CallbackWithError);
});

/**
 * @swagger
 * /getAuthenticationDetails:
 *   get:
 *     summary: Return authentication details.
 *     responses:
 *       200:
 *         description: Authentication details.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                   authenticated:
 *                     type: boolean
 *                   canAccessPrimeMusicContent:
 *                     type: boolean
 *                   customerEmail:
 *                     type: string
 *                   customerId:
 *                     type: string
 *                   customerName:
 *                     type: string
 */
app.get('/getAuthenticationDetails', (req, res) => {
    res.status(200).json(alexa.getAuthenticationDetails());
});

/**
 * @swagger
 * /checkAuthentication:
 *   get:
 *     summary: Return json with authencication info.
 *     responses:
 *       200:
 *         description: A JSON with the authentication state.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 authenticated:
 *                   type: boolean
 */
app.get("/checkAuthentication", (req, res) => {
    alexa.checkAuthentication((result, err) => {
        if (err) return res.status(500).json({ error: 'Something went wrong' });
        res.status(200).json(result);
    });
})

/**
 * @swagger
 * /getUsersMe:
 *   get:
 *     summary: Lost of information about the user.
 *     responses:
 *       200:
 *         description: Lost of information about the user.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 countryOfResidence:
 *                   type: string
 *                 email:
 *                   type: string
 *                 eulaAcceptance:
 *                   type: boolean
 *                 features:
 *                   type: array
 *                   items:
 *                     type: string
 *                 fullName:
 *                   type: string
 *                 hasActiveDopplers:
 *                   type: boolean
 *                 id:
 *                   type: string
 *                 marketPlaceDomainName:
 *                   type: string
 *                 marketPlaceId:
 *                   type: string
 *                 marketPlaceLocale:
 *                   type: string
 */
app.get('/getUsersMe', (req, res) => {
    alexa.getUsersMe((err, result) => {
        if (err) return res.status(500).json({ error: 'Something went wrong' });
        res.status(200).json(result);
    });
});

/**
 * @swagger
 * /getHousehold:
 *   get:
 *     summary: Retrieve household information.
 *     responses:
 *       200:
 *         description: Household information retrieved successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 __type:
 *                   type: string
 *                   description: The type of the household model.
 *                 accounts:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       email:
 *                         type: string
 *                         description: The email of the account.
 *                       eulaAcceptance:
 *                         type: boolean
 *                         description: Indicates if the EULA was accepted.
 *                       firstName:
 *                         type: string
 *                         description: The first name of the account holder.
 *                       fullName:
 *                         type: string
 *                         description: The full name of the account holder.
 *                       id:
 *                         type: string
 *                         description: The ID of the account.
 *                       pendingUserPin:
 *                         type: string
 *                         nullable: true
 *                         description: The pending user PIN, if any.
 *                       role:
 *                         type: string
 *                         description: The role of the account holder in the household.
 *                 id:
 *                   type: string
 *                   nullable: true
 *                   description: The ID of the household.
 */
app.get('/getHousehold', (req, res) => {
    alexa.getHousehold(((err, result) => {
        if (err) return res.status(500).json({ error: 'Something went wrong' });
        res.status(200).json(result);
    }) as CallbackWithErrorAndBody);
});


/**
 * @swagger
 * /getDevices:
 *   get:
 *     summary: Retrieve a list of devices.
 *     responses:
 *       200:
 *         description: A list of devices.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 devices:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       accountName:
 *                         type: string
 *                       appDeviceList:
 *                         type: array
 *                         items:
 *                           type: object
 *                           properties:
 *                             deviceAccountId:
 *                               type: string
 *                             deviceType:
 *                               type: string
 *                             serialNumber:
 *                               type: string
 *                       associatedUnitIds:
 *                         type: array
 *                         items:
 *                           type: string
 *                       capabilities:
 *                         type: array
 *                         items:
 *                           type: string
 *                       charging:
 *                         type: string
 *                         nullable: true
 *                       clusterMembers:
 *                         type: array
 *                         items:
 *                           type: string
 *                       deviceAccountId:
 *                         type: string
 *                       deviceFamily:
 *                         type: string
 *                       deviceOwnerCustomerId:
 *                         type: string
 *                       deviceType:
 *                         type: string
 *                       deviceTypeFriendlyName:
 *                         type: string
 *                         nullable: true
 *                       essid:
 *                         type: string
 *                         nullable: true
 *                       language:
 *                         type: string
 *                         nullable: true
 *                       macAddress:
 *                         type: string
 *                         nullable: true
 *                       online:
 *                         type: boolean
 *                       parentClusters:
 *                         type: array
 *                         items:
 *                           type: string
 *                       postalCode:
 *                         type: string
 *                         nullable: true
 *                       registrationId:
 *                         type: string
 *                         nullable: true
 *                       remainingBatteryLevel:
 *                         type: number
 *                         nullable: true
 *                       serialNumber:
 *                         type: string
 *                       softwareVersion:
 *                         type: string
 */
app.get('/getDevices', (req, res) => {
    alexa.getDevices(((err, result) => {
        if (err) return res.status(500).json({ error: 'Something went wrong' });
        res.status(200).json(result);
    }) as CallbackWithErrorAndBody);
});

type GetCards = {
    limit: number;
    beforeCreationTime: string;
};
/**
 * @swagger
 * /getCards:
 *   get:
 *     summary: Retrieve a list of cards.
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           example: 10
 *         required: true
 *         description: The number of cards to retrieve.
 *       - in: query
 *         name: beforeCreationTime
 *         schema:
 *           type: string
 *           format: date-time
 *           example: "2024-01-01T00:00:00Z"
 *         required: true
 *         description: Only retrieve cards created before this time.
 *     responses:
 *       200:
 *         description: List of cards retrieved successfully.
 *       400:
 *         description: Bad request. Invalid input parameters.
 *       500:
 *         description: Internal server error.
 */
app.get('/getCards', (req, res) => {
    const { limit, beforeCreationTime } = req.query as unknown as GetCards;
    
    if (!limit || !beforeCreationTime) {
        res.status(400).send('Bad request. Invalid input parameters.');
        return;
    }

    // Assuming getCards is a function that retrieves the cards
    alexa.getCards(limit, beforeCreationTime, (error, body) => {
        if (error) {
            res.status(500).send('Internal server error.');
            return;
        }
        res.status(200).json(body);
    });
});

type GetMedia = {
    serialOrName: string;
};
/**
 * @swagger
 * /getMedia:
 *   get:
 *     summary: Information about the media currently executing on the device.
 *     parameters:
 *       - in: query
 *         name: serialOrName
 *         example: "Kitchen"
 *         schema:
 *           type: string
 *         required: true
 *         description: The name or serial number of the device.
 *     responses:
 *       200:
 *         description: Information about the media currently executing on the device.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 clientId:
 *                   type: string
 *                   nullable: true
 *                 contentId:
 *                   type: string
 *                   nullable: true
 *                 contentType:
 *                   type: string
 *                   nullable: true
 *                 currentState:
 *                   type: string
 *                 imageURL:
 *                   type: string
 *                   nullable: true
 *                 isDisliked:
 *                   type: boolean
 *                 isLiked:
 *                   type: boolean
 *                 looping:
 *                   type: boolean
 *                 mediaOwnerCustomerId:
 *                   type: string
 *                   nullable: true
 *                 muted:
 *                   type: boolean
 *                 programId:
 *                   type: string
 *                   nullable: true
 *                 progressSeconds:
 *                   type: integer
 *                 providerId:
 *                   type: string
 *                   nullable: true
 *                 queue:
 *                   type: array
 *                   items:
 *                     type: object
 *                   nullable: true
 *                 queueId:
 *                   type: string
 *                   nullable: true
 *                 queueSize:
 *                   type: integer
 *                 radioStationId:
 *                   type: string
 *                   nullable: true
 *                 radioVariety:
 *                   type: integer
 *                 referenceId:
 *                   type: string
 *                   nullable: true
 *                 service:
 *                   type: string
 *                   nullable: true
 *                 shuffling:
 *                   type: boolean
 *                 timeLastShuffled:
 *                   type: integer
 *                 volume:
 *                   type: integer
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error:
 *                   type: string
 */
app.get('/getMedia', (req, res) => {
    const { serialOrName } = req.query as unknown as GetMedia;
    alexa.getMedia(serialOrName, (err, result) => {
        if (err) return res.status(500).json({ error: 'Something went wrong' });
        res.status(200).json(result);
    });
});

type GetPlayerInfo = {
    serialOrName: string;
};
/**
 * @swagger
 * /getPlayerInfo:
 *   get:
 *     summary: Retrieve media player information
 *     parameters:
 *       - in: query
 *         name: serialOrName
 *         example: "Kitchen"
 *         schema:
 *           type: string
 *         required: true
 *         description: The name or serial number of the device.
 *     responses:
 *       200:
 *         description: Successful response
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 clientId:
 *                   type: string
 *                   nullable: true
 *                 contentId:
 *                   type: string
 *                   nullable: true
 *                 contentType:
 *                   type: string
 *                   nullable: true
 *                 currentState:
 *                   type: string
 *                   example: "IDLE"
 *                 imageURL:
 *                   type: string
 *                   nullable: true
 *                 isDisliked:
 *                   type: boolean
 *                 isLiked:
 *                   type: boolean
 *                 looping:
 *                   type: boolean
 *                 mediaOwnerCustomerId:
 *                   type: string
 *                   nullable: true
 *                 muted:
 *                   type: boolean
 *                 programId:
 *                   type: string
 *                   nullable: true
 *                 progressSeconds:
 *                   type: integer
 *                   example: 0
 *                 providerId:
 *                   type: string
 *                   nullable: true
 *                 queue:
 *                   type: array
 *                   items:
 *                     type: object
 *                   nullable: true
 *                 queueId:
 *                   type: string
 *                   nullable: true
 *                 queueSize:
 *                   type: integer
 *                   example: 0
 *                 radioStationId:
 *                   type: string
 *                   nullable: true
 *                 radioVariety:
 *                   type: integer
 *                   example: 0
 *                 referenceId:
 *                   type: string
 *                   nullable: true
 *                 service:
 *                   type: string
 *                   nullable: true
 *                 shuffling:
 *                   type: boolean
 *                 timeLastShuffled:
 *                   type: integer
 *                   example: 0
 *                 volume:
 *                   type: integer
 *                   example: 43
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error:
 *                   type: string
 */
app.get("/getPlayerInfo", (req, res) => {
    const { serialOrName } = req.query as unknown as GetMedia;
    alexa.getPlayerInfo(serialOrName, (err, result) => {
        if (err) return res.status(500).json({ error: 'Something went wrong' });
        res.status(200).json(result);
    });
});

/**
 * @swagger
 * /getLists:
 *   get:
 *     summary: Retrieve something
 *     responses:
 *       200:
 *         description: Successful response
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   archived:
 *                     type: boolean
 *                   createdDate:
 *                     type: integer
 *                   customerId:
 *                     type: string
 *                   defaultList:
 *                     type: boolean
 *                   itemId:
 *                     type: string
 *                   listIds:
 *                     type: array
 *                     items:
 *                       type: string
 *                   listReorderVersion:
 *                     type: string
 *                     nullable: true
 *                   name:
 *                     type: string
 *                     nullable: true
 *                   nbestItems:
 *                     type: string
 *                     nullable: true
 *                   originalAudioId:
 *                     type: string
 *                     nullable: true
 *                   type:
 *                     type: string
 *                   updatedDate:
 *                     type: integer
 *                   version:
 *                     type: integer
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error:
 *                   type: string
 */
app.get("/getLists", (req, res) => {
    alexa.getLists((err, result) => {
        if (err) return res.status(500).json({ error: 'Something went wrong' });
        res.status(200).json(result);
    });
});


/**
 * @swagger
 * /getSmarthomeDevices:
 *   get:
 *     summary: Return smart home devices.
 *     responses:
 *       200:
 *         description: A list of smart home devices.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 devices:
 *                   type: array
 *                   items:
 *                     type: object
 *                     additionalProperties:
 *                       type: object
 */
app.get('/getSmarthomeDevices', (req, res) => {
    alexa.getSmarthomeDevices(((err, result) => {
        if (err) {
            return res.status(500).json({ error: 'Something went wrong' });
        }
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(result));
    }) as CallbackWithErrorAndBody);
});

/**
 * @swagger
 * /names:
 *   get:
 *     summary: Returns a list of Serial
 *     responses:
 *       200:
 *         description: A list of Serial
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   accountName:
 *                     type: string
 *                     example: "JohnDoe"
 *                   appDeviceList:
 *                     type: array
 *                     items:
 *                       type: object
 *                       properties:
 *                         deviceAccountId:
 *                           type: string
 *                           example: "123"
 *                         deviceType:
 *                           type: string
 *                           example: "Echo"
 *                         serialNumber:
 *                           type: string
 *                           example: "ABC123"
 *                   capabilities:
 *                     type: array
 *                     items:
 *                       type: string
 *                       example: "MusicPlayer"
 *                   charging:
 *                     type: string
 *                     example: "Not Charging"
 *                   deviceAccountId:
 *                     type: string
 *                     example: "123"
 *                   deviceFamily:
 *                     type: string
 *                     example: "Echo"
 *                   deviceOwnerCustomerId:
 *                     type: string
 *                     example: "456"
 *                   deviceType:
 *                     type: string
 *                     example: "Echo"
 *                   deviceTypeFriendlyName:
 *                     type: string
 *                     example: "Echo Dot"
 *                   essid:
 *                     type: string
 *                     example: "MyWiFi"
 *                   language:
 *                     type: string
 *                     example: "en-US"
 *                   macAddress:
 *                     type: string
 *                     example: "00:11:22:33:44:55"
 *                   online:
 *                     type: boolean
 *                     example: true
 *                   postalCode:
 *                     type: string
 *                     example: "12345"
 *                   registrationId:
 *                     type: string
 *                     example: "789"
 *                   remainingBatteryLevel:
 *                     type: string
 *                     example: "100%"
 *                   serialNumber:
 *                     type: string
 *                     example: "ABC123"
 *                   softwareVersion:
 *                     type: string
 *                     example: "1.0.0"
 *                   isControllable:
 *                     type: boolean
 *                     example: true
 *                   hasMusicPlayer:
 *                     type: boolean
 *                     example: true
 *                   isMultiroomDevice:
 *                     type: boolean
 *                     example: false
 *                   isMultiroomMember:
 *                     type: boolean
 *                     example: false
 *                   wakeWord:
 *                     type: string
 *                     example: "Alexa"
 */
app.get('/names', (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(alexa.names));
});

type SendCommand = {
    serialOrName: string,
    command: SequenceNodeCommand,
    value: SequenceValue
};
/**
 * @swagger
 * /sendCommand:
 *   post:
 *     summary: Send a command to a device.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               serialOrName:
 *                 type: string
 *                 example: "Kitchen"
 *               command:
 *                 type: string
 *                 example: "speak"
 *                 enum:
 *                   - weather
 *                   - traffic
 *                   - flashbriefing
 *                   - goodmorning
 *                   - funfact
 *                   - joke
 *                   - cleanup
 *                   - singasong
 *                   - tellstory
 *                   - calendarToday
 *                   - calendarTomorrow
 *                   - calendarNext
 *                   - textCommand
 *                   - curatedtts
 *                   - volume
 *                   - deviceStop
 *                   - deviceStopAll
 *                   - deviceDoNotDisturb
 *                   - deviceDoNotDisturbAll
 *                   - speak
 *                   - skill
 *                   - notification
 *                   - announcement
 *                   - ssml
 *                   - fireTVTurnOn
 *                   - fireTVTurnOff
 *                   - fireTVTurnOnOff
 *                   - fireTVPauseVideo
 *                   - fireTVResumeVideo
 *                   - fireTVNavigateHome
 *               value:
 *                 oneOf:
 *                   - type: string
 *                     example: "Hello World!"
 *                   - type: number
 *                   - type: boolean
 *                   - type: object
 *                     properties:
 *                       title:
 *                         type: string
 *                       text:
 *                         type: string
 *             required:
 *               - serialOrName
 *               - command
 *               - value
 *     responses:
 *       200:
 *         description: Command sent successfully.
 *       400:
 *         description: Bad request. Invalid input parameters.
 *       500:
 *         description: Internal server error.
 */
app.post('/sendCommand', (req, res) => {
    const sendSequenceCommand: SendCommand = req.body;
    alexa.sendSequenceCommand(
        sendSequenceCommand.serialOrName,
        sendSequenceCommand.command,
        sendSequenceCommand.value
    );
    res.sendStatus(200);
});

type Speak = {
    serialOrName: string,
    text: string
};
/**
 * @swagger
 * /speak:
 *   post:
 *     summary: Sends a text for Alexa to say it.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               serialOrName:
 *                 type: string
 *                 example: "Kitchen"
 *               text:
 *                 type: string
 *                 example: "Hello!"
 *             required:
 *               - serialOrName
 *               - text
 *     responses:
 *       200:
 *         description: Command sent successfully.
 *       400:
 *         description: Bad request. Invalid input parameters.
 *       500:
 *         description: Internal server error.
 */
app.post('/speak', (req, res) => {
    const data: Speak = req.body;
    alexa.sendSequenceCommand(data.serialOrName, 'speak', data.text);
    res.sendStatus(200);
});

/**
 * @swagger
 * /getMusicProviders:
 *   get:
 *     summary: Return music providers.
 *     responses:
 *       200:
 *         description: A list of smart home devices.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 items:
 *                   type: array
 *                   items:
 *                     type: object
 *                     additionalProperties:
 *                       type: object
 */
 app.get('/getMusicProviders', (req, res) => {
    alexa.getMusicProviders((err, result) => {
        if (err) {
            return res.status(500).json({ error: 'Something went wrong' });
        }
        return res.json(result);
    });
});

type PlayMusicProvider = {
    serialOrName: string,
    providerId: string,
    searchPhrase: string
};
/**
 * @swagger
 * /playMusicProvider:
 *   post:
 *     summary: Plays a music with provider.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               serialOrName:
 *                 type: string
 *                 example: "Kitchen"
 *               providerId:
 *                 type: string
 *                 example: "AMAZON_MUSIC"
 *               searchPhrase:
 *                 type: string
 *                 example: "Happy birthday"
 *             required:
 *               - serialOrName
 *               - providerId
 *               - searchPhrase
 *     responses:
 *       200:
 *         description: Command sent successfully.
 *       400:
 *         description: Bad request. Invalid input parameters.
 *       500:
 *         description: Internal server error.
 */
 app.post('/playMusicProvider', (req, res) => {
    const data: PlayMusicProvider = req.body;
    alexa.playMusicProvider(data.serialOrName, data.providerId, data.searchPhrase, (err, result) => {
        if (err) {
            return res.status(500).json({ error: 'Something went wrong' });
        }
        return res.json(result);
    });
});

registerEndpoints(app, () => alexa);

app.listen(expressPort, () => {
    console.log(`Example app listening on port ${expressPort}`)
});

function extractUrl(errorMessage: string) {
    const urlPattern = /http:\/\/[^\s:\/]+:\d+\//;
    const match = errorMessage.match(urlPattern);
    return match ? match[0] : "no match";
}

function readFromFileAbsolutePath(path: string) {
    try {
        const data = fs.readFileSync(path, 'utf8');
        return JSON.parse(data);
    } catch (err: any) {
        if (err.code === 'ENOENT') {
            return null;
        } else {
            console.error(`Error reading file ${path}`, err);
            return null;
        }
    }
}

function readFromFile(path: string) {
    return readFromFileAbsolutePath(`${alexaRemotePath}${separator}${path}`);
}

function writeToFile(path:string, data: any) {
    try {
        const jsonString = JSON.stringify(data, null, 2);
        const target = `${alexaRemotePath}${separator}${path}`;
        // Write to a temporary file first, so a crash cannot leave half a file.
        const temporary = `${target}.tmp`;
        fs.writeFileSync(temporary, jsonString, { mode: 0o600 });
        fs.renameSync(temporary, target);
        console.log(`Successfully written ${path}`);
    } catch (err) {
        console.error(`Error writing file ${path}`, err);
    }
}

function restrictToOwner(path: string, mode: number) {
    try {
        fs.chmodSync(path, mode);
    } catch (err: any) {
        console.warn(`Could not restrict permissions of ${path}: ${err.message}`);
    }
}
