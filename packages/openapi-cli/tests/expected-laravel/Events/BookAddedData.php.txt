<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Events;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\MapOf;
use Padosoft\OpenApi\Data\Missing;
use Padosoft\OpenApi\Tests\Fixtures\Generated\Schemas\Book;

final readonly class BookAddedData implements Data
{
    /** @param array<string, string>|Missing $labels */
    public function __construct(
        public Book $book,
        #[MapOf('string')]
        public array|Missing $labels = Missing::Value,
    ) {}
}
