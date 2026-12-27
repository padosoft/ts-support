<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Events;

use InvalidArgumentException;
use Padosoft\OpenApi\Data\Hydrator;
use Padosoft\OpenApi\Data\Serializer;
use Padosoft\OpenApi\Events\CloudEvent;
use Padosoft\OpenApi\Events\EventFactory;
use stdClass;

/** A book was added to the catalog. Webhook: Sent to catalogs that list the books of the library. */
final readonly class BookAdded
{
    public const TYPE = 'example.library.book.added.v1';

    /** Who says it. The `{name}` parts are parameters of `toEvent()`. */
    public const SOURCE = 'urn:library:catalog';

    public function __construct(public BookAddedData $data) {}

    /** The event to give to the outbox. */
    public function toEvent(EventFactory $factory, ?string $subject = null, ?CloudEvent $causedBy = null): CloudEvent
    {
        $data = (new Serializer)->toWire($this->data);
        assert($data instanceof stdClass);

        return $factory->make(self::TYPE, $data, subject: $subject, source: 'urn:library:catalog', causedBy: $causedBy);
    }

    /** What a received event says. Its data has passed the schema of the type. */
    public static function from(CloudEvent $event): self
    {
        if ($event->type !== self::TYPE) {
            throw new InvalidArgumentException('Expected an event of the type '.self::TYPE.'.');
        }

        return new self((new Hydrator)->hydrate(BookAddedData::class, $event->data ?? new stdClass));
    }
}
