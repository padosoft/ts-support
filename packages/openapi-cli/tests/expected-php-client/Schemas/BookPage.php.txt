<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Schemas;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\ListOf;
use Padosoft\OpenApi\Data\Wire;

final readonly class BookPage implements Data
{
    /** @param list<Book> $items */
    public function __construct(
        #[ListOf(Book::class)]
        public array $items,
        #[Wire('next_cursor')]
        public ?string $nextCursor,
    ) {}
}
