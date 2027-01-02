// Imported before anything that makes a schema: the rules of the page and the box allow no `eval`, so no compiled validators.
import { z } from 'zod'

z.config({ jitless: true })
