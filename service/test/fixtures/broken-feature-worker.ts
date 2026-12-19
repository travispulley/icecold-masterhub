// A feature Worker that fails while loading, as one would if libc could not be loaded.
throw new Error("no libc in this Worker");
