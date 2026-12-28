// Round PI: a file as it is sent to the server.
//
// Chrome reads a file from the disk 16 KB at a time while it sends it: 700 MB took 2.3 s to a server on the same machine.
// A slice of the file, all of it, goes by another way and takes 1.3 s.

/** Less is sent before the difference shows. */
const FEWEST_BYTES = 1 << 20;

/** What to put into a form for `file`, whose name is given to `FormData.append` beside it. */
export const uploadPart = <Log extends Blob>(file: Log): Log | Blob => file.size < FEWEST_BYTES ? file : file.slice(0, file.size, file.type);
