const LOG_LEVELS = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };
let currentLogLevel = LOG_LEVELS.INFO;

const log = (level, levelName, message, args) => {
  if (level < currentLogLevel) return;
  const prefix = `[Gemini] [${levelName}]`;
  if (args) {
    console.log(`${prefix} ${message}`, args);
  } else {
    console.log(`${prefix} ${message}`);
  }
};

export const logger = {
  setLevel(level) { if (level in LOG_LEVELS) currentLogLevel = LOG_LEVELS[level]; },
  debug(message, args) { log(LOG_LEVELS.DEBUG, 'DEBUG', message, args); },
  info(message, args) { log(LOG_LEVELS.INFO, 'INFO', message, args); },
  warn(message, args) { log(LOG_LEVELS.WARN, 'WARN', message, args); },
  error(message, args) { log(LOG_LEVELS.ERROR, 'ERROR', message, args); }
};

export default logger;
