import { options } from 'preact';
import { installFabricMock } from './helpers/fabric-mock';

// Preact's default after-paint scheduler pairs requestAnimationFrame with a timeout and later calls
// cancelAnimationFrame and clearTimeout. Test files install, fake, and remove those globals, so a
// callback scheduled in one file could fire in the next one and fail there. Scheduling on a timer
// captured at startup keeps effect flushing independent of those globals.
const scheduleTimer = setTimeout;

options.requestAnimationFrame = (callback) => {
  scheduleTimer(callback, 0);
};

// The annotation editor defines Fabric subclasses when its module loads, so they keep whichever
// Fabric they saw first. Any test file can load the editor through the widget, which means the
// mock must be in place before the first test file runs, not only in the files that render it.
installFabricMock();
