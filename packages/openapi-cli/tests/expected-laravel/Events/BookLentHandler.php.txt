<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Events;

use Padosoft\OpenApi\Events\CloudEvent;
use Padosoft\OpenApi\Events\Receiver\EventHandler;

/**
 * Extend it and name the class in `openapi-events.receiver.handlers` under
 * `BookLent::TYPE`.
 */
abstract class BookLentHandler implements EventHandler
{
    final public function handle(CloudEvent $event): void
    {
        $this->on(BookLent::from($event), $event);
    }

    /** Events may arrive out of order: judge by `$envelope->time` and `$envelope->subject`. */
    abstract protected function on(BookLent $event, CloudEvent $envelope): void;
}
