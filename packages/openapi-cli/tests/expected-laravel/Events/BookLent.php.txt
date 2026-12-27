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

/** A book was lent to a member. */
final readonly class BookLent
{
    public const TYPE = 'example.library.book.lent.v1';

    /** Who says it. The `{name}` parts are parameters of `toEvent()`. */
    public const SOURCE = 'urn:library:branch:{branch}';

    public function __construct(public BookLentData $data) {}

    /** The event to give to the outbox. */
    public function toEvent(EventFactory $factory, string $branch, ?string $subject = null, ?CloudEvent $causedBy = null): CloudEvent
    {
        if ($branch === '') {
            throw new InvalidArgumentException('The source of example.library.book.lent.v1 needs a value for "branch".');
        }

        $data = (new Serializer)->toWire($this->data);
        assert($data instanceof stdClass);

        return $factory->make(self::TYPE, $data, subject: $subject, source: 'urn:library:branch:'.rawurlencode($branch), causedBy: $causedBy);
    }

    /** What a received event says. Its data has passed the schema of the type. */
    public static function from(CloudEvent $event): self
    {
        if ($event->type !== self::TYPE) {
            throw new InvalidArgumentException('Expected an event of the type '.self::TYPE.'.');
        }

        return new self((new Hydrator)->hydrate(BookLentData::class, $event->data ?? new stdClass));
    }
}
